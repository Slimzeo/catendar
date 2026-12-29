package calendar

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

type TrashItem struct {
	ID           int64     `json:"id"`
	Title        string    `json:"title"`
	Phase        string    `json:"phase"`
	Color        string    `json:"color"`
	Start        string    `json:"start"`
	DiscardedAt  time.Time `json:"discardedAt"`
	DiscardedDay string    `json:"discardedDay"`
	OriginalDay  string    `json:"originalDay"`
	FromIdea     bool      `json:"fromIdea,omitempty"`
}

// MoveTaskToTrash removes a visible card from active work without deleting its
// identity, content, phase, or daily revisions. The discard starts on the local
// day the action happens, so earlier Board history remains viewable.
func (s *Service) MoveTaskToTrash(ctx context.Context, id int64, day string) (TrashItem, error) {
	day, err := normalizeBoardDay(day)
	if err != nil {
		return TrashItem{}, err
	}
	if id <= 0 {
		return TrashItem{}, errors.New("task id must be positive")
	}

	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return TrashItem{}, fmt.Errorf("begin move to trash: %w", err)
	}
	defer tx.Rollback()

	if err := checkNotParked(ctx, tx, id); err != nil {
		return TrashItem{}, err
	}
	var exists bool
	if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM task_trash WHERE event_id = ?)", id).Scan(&exists); err != nil {
		return TrashItem{}, fmt.Errorf("inspect trash: %w", err)
	}
	if exists {
		return TrashItem{}, errors.New("this task is already in Trash")
	}

	event, err := boardEvent(ctx, tx, id, day, now.Format(dateLayout))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return TrashItem{}, errors.New("this task is not on the selected board")
		}
		return TrashItem{}, err
	}
	return commitTrash(ctx, tx, event, day, now, false)
}

func (s *Service) MoveIdeaToTrash(ctx context.Context, id int64) (TrashItem, error) {
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return TrashItem{}, err
	}
	defer tx.Rollback()
	event, err := scanEvent(tx.QueryRowContext(ctx, ideaSelect+" WHERE id=?", id))
	if err != nil {
		return TrashItem{}, err
	}
	return commitTrash(ctx, tx, event, now.Format(dateLayout), now, true)
}

func commitTrash(ctx context.Context, tx *sql.Tx, event Event, day string, now time.Time, fromIdea bool) (TrashItem, error) {
	item := TrashItem{
		FromIdea:     fromIdea,
		ID:           event.ID,
		Title:        event.Title,
		Phase:        event.Phase,
		Color:        event.Color,
		Start:        event.Start,
		DiscardedAt:  now,
		DiscardedDay: trashStartDay(day, now),
		OriginalDay:  day,
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO task_trash (event_id, discarded_at, discarded_day, original_day, original_phase)
		VALUES (?, ?, ?, ?, ?)
	`, event.ID, now, item.DiscardedDay, day, event.Phase); err != nil {
		return TrashItem{}, fmt.Errorf("move task to trash: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return TrashItem{}, fmt.Errorf("commit move to trash: %w", err)
	}
	return item, nil
}

// A discard made from a historical Board starts on that viewed day so the
// action is visible there while earlier history stays intact. A future Board
// cannot hide work from today, so it starts on the current local day.
func trashStartDay(viewedDay string, now time.Time) string {
	today := now.Format(dateLayout)
	if viewedDay > today {
		return today
	}
	return viewedDay
}

func (s *Service) GetTrash(ctx context.Context) ([]TrashItem, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT t.event_id, e.title, t.original_phase, e.color, e.start,
			t.discarded_at, t.discarded_day, t.original_day,
			EXISTS (SELECT 1 FROM task_ideas i WHERE i.event_id=t.event_id AND i.return_day IS NULL)
		FROM task_trash t
		JOIN events e ON e.id = t.event_id
		ORDER BY t.discarded_at DESC, t.event_id DESC
	`)
	if err != nil {
		return nil, fmt.Errorf("read trash: %w", err)
	}
	defer rows.Close()

	items := make([]TrashItem, 0)
	for rows.Next() {
		var item TrashItem
		var discardedAt sql.NullTime
		if err := rows.Scan(
			&item.ID, &item.Title, &item.Phase, &item.Color, &item.Start,
			&discardedAt, &item.DiscardedDay, &item.OriginalDay, &item.FromIdea,
		); err != nil {
			return nil, fmt.Errorf("read trash item: %w", err)
		}
		item.DiscardedAt = discardedAt.Time
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read trash: %w", err)
	}
	return items, nil
}

// RestoreTaskFromTrash returns parked ideas to Ideas. Tasks return to today's
// board in their original phase, keeping their identity and dependencies.
func (s *Service) RestoreTaskFromTrash(ctx context.Context, id int64) (*Event, error) {
	if id <= 0 {
		return nil, errors.New("task id must be positive")
	}
	now := s.now()
	today := now.Format(dateLayout)

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin restore from trash: %w", err)
	}
	defer tx.Rollback()

	var originalPhase, originalDay string
	if err := tx.QueryRowContext(ctx, `
		SELECT original_phase, original_day FROM task_trash WHERE event_id = ?
	`, id).Scan(&originalPhase, &originalDay); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, errors.New("this task is not in Trash")
		}
		return nil, fmt.Errorf("read trash item: %w", err)
	}
	phase, err := validatePhase(originalPhase)
	if err != nil {
		return nil, errors.New("the discarded task has an invalid phase")
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM task_trash WHERE event_id = ?", id); err != nil {
		return nil, fmt.Errorf("restore task from trash: %w", err)
	}
	event, err := scanEvent(tx.QueryRowContext(ctx, ideaSelect+" WHERE id=?", id))
	if errors.Is(err, sql.ErrNoRows) {
		event, err = boardEvent(ctx, tx, id, originalDay, today)
		if err == nil {
			event.Phase = phase
			event, err = returnToBoard(ctx, tx, event, today, now)
		}
	}
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit restore from trash: %w", err)
	}
	return &event, nil
}
