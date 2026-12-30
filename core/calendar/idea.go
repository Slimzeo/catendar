package calendar

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// Use the exact revision shown when a task was parked. Unscheduled notes and
// legacy calendar cards without a daily revision use their canonical event.
const ideaSelect = `
	WITH active AS (
		SELECT i.id AS position, i.event_id,
			(SELECT MAX(d.day) FROM event_days d WHERE d.event_id=i.event_id AND d.day<=i.source_day) AS revision
		FROM task_ideas i WHERE i.return_day IS NULL
			AND NOT EXISTS (SELECT 1 FROM task_trash t WHERE t.event_id=i.event_id)
	), ideas AS (
		SELECT d.event_id AS id, ` + eventFields + `, a.position
		FROM active a JOIN event_days d ON d.event_id=a.event_id AND d.day=a.revision
		UNION ALL
		SELECT e.id, ` + eventFields + `, a.position
		FROM active a JOIN events e ON e.id=a.event_id WHERE a.revision IS NULL
	)
	SELECT id, ` + eventFields + ` FROM ideas`

func (s *Service) GetIdeas(ctx context.Context) ([]Event, error) {
	rows, err := s.db.QueryContext(ctx, ideaSelect+" ORDER BY position DESC")
	if err != nil {
		return nil, err
	}
	ideas, err := collectEvents(rows)
	if ideas == nil && err == nil {
		ideas = []Event{}
	}
	return ideas, err
}

func insertIdea(ctx context.Context, tx *sql.Tx, event Event, sourceDay, fromDay string) (Event, error) {
	_, err := tx.ExecContext(ctx, "INSERT INTO task_ideas (event_id, source_day, from_day) VALUES (?, ?, ?)", event.ID, sourceDay, fromDay)
	return event, err
}

func (s *Service) CreateIdea(ctx context.Context, text string) (*Event, error) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return nil, errors.New("write something before saving the idea")
	}
	firstLine, _, _ := strings.Cut(trimmed, "\n")
	title := []rune(strings.TrimSpace(firstLine))
	if len(title) > 80 {
		title = append(title[:79], '…')
	}
	now := s.now()
	return s.writeEvent(ctx, func(tx *sql.Tx) (Event, error) {
		// An empty start keeps the note unscheduled until its first promotion.
		event, err := createEventTx(ctx, tx, EventInput{Title: string(title), Description: text,
			Color: defaultEventColor, AllDay: true, Phase: PhaseTodo}, now)
		if err != nil {
			return Event{}, err
		}
		return insertIdea(ctx, tx, event, "", now.Format(dateLayout))
	})
}

func (s *Service) MoveTaskToIdeas(ctx context.Context, id int64, day string) (*Event, error) {
	day, err := normalizeBoardDay(day)
	if err != nil {
		return nil, err
	}
	now := s.now()
	return s.writeEvent(ctx, func(tx *sql.Tx) (Event, error) {
		var trashed bool
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM task_trash WHERE event_id=?)", id).Scan(&trashed); err != nil {
			return Event{}, err
		}
		if trashed {
			return Event{}, errors.New("restore the task from Trash first")
		}
		event, err := boardEvent(ctx, tx, id, day, now.Format(dateLayout))
		if err != nil {
			return Event{}, err
		}
		return insertIdea(ctx, tx, event, day, min(day, now.Format(dateLayout)))
	})
}

func checkNotParked(ctx context.Context, tx *sql.Tx, id int64) error {
	var parked bool
	if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM task_ideas WHERE event_id=? AND return_day IS NULL)", id).Scan(&parked); err != nil {
		return err
	}
	if parked {
		return errors.New("this task is in Ideas")
	}
	return nil
}

func (s *Service) RestoreIdeaToBoard(ctx context.Context, id int64, day string) (*Event, error) {
	day, err := normalizeBoardDay(day)
	if err != nil {
		return nil, err
	}
	now := s.now()
	return s.writeEvent(ctx, func(tx *sql.Tx) (Event, error) {
		event, err := scanEvent(tx.QueryRowContext(ctx, ideaSelect+" WHERE id=?", id))
		if errors.Is(err, sql.ErrNoRows) {
			return Event{}, errors.New("this task is no longer in Ideas")
		}
		if err != nil {
			return Event{}, err
		}
		// End an earlier, overlapping stay too if the user explicitly picks
		// a date in the middle of their task's history.
		if _, err := tx.ExecContext(ctx, `UPDATE task_ideas SET return_day=?1 WHERE event_id=?2
			AND (return_day IS NULL OR (from_day<=?1 AND return_day>?1))`, day, id); err != nil {
			return Event{}, err
		}
		return returnToBoard(ctx, tx, event, day, now)
	})
}

// Re-enroll even when the previous daily snapshot has expired (e.g. a done
// task), while preserving its scheduled date and any later revisions.
func returnToBoard(ctx context.Context, tx *sql.Tx, event Event, day string, now time.Time) (Event, error) {
	if err := preserveOriginal(ctx, tx, event, day); err != nil {
		return Event{}, err
	}
	if event.Start == "" {
		event.Start = day + "T00:00:00"
		event.End = event.Start
	}
	event.UpdatedAt = now
	if err := writeDay(ctx, tx, event, day, true); err != nil {
		return Event{}, err
	}
	later, err := hasLaterRevision(ctx, tx, event.ID, day)
	if err != nil || later {
		return event, err
	}
	return event, updateCanonicalEvent(ctx, tx, event)
}
