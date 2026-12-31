package main

import (
	"context"

	"catendar-wails/core/calendar"
)

type CalendarApp struct {
	calendar *calendar.Service
}

func NewCalendarApp(calendarService *calendar.Service) *CalendarApp {
	return &CalendarApp{calendar: calendarService}
}

func (a *CalendarApp) GetEvents(start, end string) ([]calendar.Event, error) {
	return a.calendar.GetEventsByDateRange(context.Background(), start, end)
}

func (a *CalendarApp) GetBoardEvents(day string) ([]calendar.Event, error) {
	return a.calendar.GetBoardEvents(context.Background(), day)
}

func (a *CalendarApp) GetBoardSnapshot(day string) (calendar.BoardSnapshot, error) {
	return a.calendar.GetBoardSnapshot(context.Background(), day)
}

func (a *CalendarApp) SetBoardEventPhase(id int64, phase string, day string) (*calendar.Event, error) {
	return a.calendar.SetBoardEventPhase(context.Background(), id, phase, day)
}

func (a *CalendarApp) ReorderBoardEvent(day string, phase string, id int64, beforeID int64) error {
	return a.calendar.ReorderBoardEvent(context.Background(), day, phase, id, beforeID)
}

func (a *CalendarApp) CreateEvent(input calendar.EventInput) (*calendar.Event, error) {
	return a.calendar.CreateEvent(context.Background(), input)
}

func (a *CalendarApp) UpdateEvent(id int64, input calendar.EventInput) (*calendar.Event, error) {
	return a.calendar.UpdateEvent(context.Background(), id, input)
}

func (a *CalendarApp) SetEventPhase(id int64, phase string) (*calendar.Event, error) {
	return a.calendar.SetEventPhase(context.Background(), id, phase)
}

func (a *CalendarApp) DeleteEvent(id int64) error {
	return a.calendar.DeleteEvent(context.Background(), id)
}

func (a *CalendarApp) GetTaskGraph(day string) (calendar.TaskGraph, error) {
	return a.calendar.GetTaskGraph(context.Background(), day)
}

func (a *CalendarApp) SaveGraphPositions(day string, positions []calendar.TaskPosition) error {
	return a.calendar.SaveGraphPositions(context.Background(), day, positions)
}

func (a *CalendarApp) AddTaskDependency(prerequisiteID, dependentID int64) (calendar.TaskDependency, error) {
	return a.calendar.AddTaskDependency(context.Background(), prerequisiteID, dependentID)
}

func (a *CalendarApp) RemoveTaskDependency(prerequisiteID, dependentID int64) error {
	return a.calendar.RemoveTaskDependency(context.Background(), prerequisiteID, dependentID)
}

func (a *CalendarApp) MoveTaskToTrash(id int64, day string) (calendar.TrashItem, error) {
	return a.calendar.MoveTaskToTrash(context.Background(), id, day)
}

func (a *CalendarApp) GetTrash() ([]calendar.TrashItem, error) {
	return a.calendar.GetTrash(context.Background())
}

func (a *CalendarApp) RestoreTaskFromTrash(id int64) (*calendar.Event, error) {
	return a.calendar.RestoreTaskFromTrash(context.Background(), id)
}

func (a *CalendarApp) GetIdeas() ([]calendar.Event, error) {
	return a.calendar.GetIdeas(context.Background())
}

func (a *CalendarApp) CreateIdea(text string) (*calendar.Event, error) {
	return a.calendar.CreateIdea(context.Background(), text)
}

func (a *CalendarApp) MoveTaskToIdeas(id int64, day string) (*calendar.Event, error) {
	return a.calendar.MoveTaskToIdeas(context.Background(), id, day)
}

func (a *CalendarApp) RestoreIdeaToBoard(id int64, day string) (*calendar.Event, error) {
	return a.calendar.RestoreIdeaToBoard(context.Background(), id, day)
}

func (a *CalendarApp) MoveIdeaToTrash(id int64) (calendar.TrashItem, error) {
	return a.calendar.MoveIdeaToTrash(context.Background(), id)
}
