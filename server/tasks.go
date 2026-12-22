package main

import (
	"regexp"
	"slices"
	"strings"
	"time"
)

// What the project has to do. People and agents share one list: anyone can add a task, take it, date it or
// mark it done. What an agent is doing right now is something else, in status.go.

const selectTasks = `SELECT t.id, t.title, t.body, t.state, t.starts, t.due, t.doc_id, t.mockup_id, t.created_by, t.created_at,
	t.updated_by, t.updated_at, COALESCE((SELECT group_concat(member_id) FROM task_members WHERE task_id = t.id), '')
	FROM tasks t `

func readTask(scan scanner) (task Task) {
	var who string
	scan(&task.ID, &task.Title, &task.Body, &task.State, &task.Start, &task.Due, &task.DocID, &task.MockupID, &task.CreatedBy,
		&task.CreatedAt, &task.UpdatedBy, &task.UpdatedAt, &who)
	task.MemberIDs = []int64{}
	if who != "" {
		task.MemberIDs = fromJSON[[]int64]("[" + who + "]")
	}
	slices.Sort(task.MemberIDs)
	return task
}

// tasks lists all that is left to do, the most urgent first, then what was done, the latest first.
func (t *tx) tasks() []Task {
	const order = " ORDER BY t.due = '', t.due, t.id LIMIT ?"
	return append(list(t, readTask, selectTasks+"WHERE t.state != 'done'"+order, maxTasks),
		list(t, readTask, selectTasks+"WHERE t.state = 'done' ORDER BY t.updated_at DESC, t.id DESC LIMIT ?", tasksDone)...)
}

func (t *tx) task(id int64) (Task, error) {
	task, ok := first(t, readTask, selectTasks+"WHERE t.id = ?", id)
	if !ok {
		return task, fail("not_found", 404, sprintf("There is no task %d.", id))
	}
	return task, nil
}

// taskEdit is what to change. nil keeps what the task has, and 0 removes a link.
type taskEdit struct {
	title, body, state, start, due *string
	members                        *[]int64
	docID, mockupID                *int64
}

var dayFormat = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// asDay checks a date without a time, as the same day must show for everyone. It can be empty.
func asDay(given string) (string, error) {
	day := strings.TrimSpace(given)
	if day == "" {
		return "", nil
	}
	if _, err := time.Parse(time.DateOnly, day); err != nil || !dayFormat.MatchString(day) {
		return "", fail("bad_request", 400, "Dates look like 2026-12-31.")
	}
	return day, nil
}

func (t *tx) applyTask(task *Task, edit taskEdit) (err error) {
	if edit.title != nil {
		if task.Title, err = singleLine(*edit.title, maxTitle, true); err != nil {
			return err
		}
	}
	if edit.body != nil {
		if task.Body, err = text(*edit.body, maxMessage, false); err != nil {
			return err
		}
	}
	if edit.state != nil {
		if task.State = *edit.state; !slices.Contains([]string{"todo", "doing", "review", "done"}, task.State) {
			return fail("bad_request", 400, "state is todo, doing, review or done.")
		}
	}
	if edit.start != nil {
		if task.Start, err = asDay(*edit.start); err != nil {
			return err
		}
	}
	if edit.due != nil {
		if task.Due, err = asDay(*edit.due); err != nil {
			return err
		}
	}
	if task.Start != "" && task.Due != "" && task.Start > task.Due {
		return fail("bad_dates", 400, "The start is after the due date.")
	}
	if edit.members != nil {
		ids := slices.Clone(*edit.members)
		slices.Sort(ids)
		if ids = slices.Compact(ids); len(ids) > taskMembers {
			return fail("bad_request", 400, sprintf("At most %d people and agents on one task.", taskMembers))
		}
		for _, id := range ids {
			// Someone who left can stay on a task, but cannot be put on it.
			if m, err := t.member(id); err != nil {
				return err
			} else if m.Removed && !slices.Contains(task.MemberIDs, id) {
				return fail("not_found", 404, "No such member.")
			}
		}
		task.MemberIDs = ids
	}
	if edit.docID != nil {
		task.DocID = nil
		if *edit.docID != 0 {
			if _, err := t.doc(*edit.docID); err != nil {
				return err
			}
			task.DocID = edit.docID
		}
	}
	if edit.mockupID != nil {
		task.MockupID = nil
		if *edit.mockupID != 0 {
			if _, err := t.mockup(*edit.mockupID); err != nil {
				return err
			}
			task.MockupID = edit.mockupID
		}
	}
	return nil
}

// saveTask changes a task, or adds one when id is 0.
func (t *tx) saveTask(author Member, id int64, edit taskEdit) (Task, error) {
	task := Task{State: "todo", MemberIDs: []int64{}}
	wasOpen := false
	if id != 0 {
		var err error
		if task, err = t.task(id); err != nil {
			return task, err
		}
		wasOpen = task.State != "done"
	} else if edit.title == nil {
		return task, fail("empty", 400, "A new task needs a title.")
	}
	if err := t.applyTask(&task, edit); err != nil {
		return task, err
	}
	// Only those left to do count: older ones that are done no longer show, so nobody could delete them.
	if !wasOpen && task.State != "done" {
		if n, _ := value[int64](t, "SELECT count(*) FROM tasks WHERE state != 'done'"); n >= maxTasks {
			return task, fail("task_limit", 413, sprintf("This project already has %d tasks left to do. Finish or delete some first.", maxTasks))
		}
	}
	if id == 0 {
		id = t.insert("INSERT INTO tasks (title, body, state, starts, due, doc_id, mockup_id, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?8, ?9, ?8, ?9)",
			task.Title, task.Body, task.State, task.Start, task.Due, task.DocID, task.MockupID, author.ID, now())
	} else {
		t.exec("UPDATE tasks SET title = ?, body = ?, state = ?, starts = ?, due = ?, doc_id = ?, mockup_id = ?, updated_by = ?, updated_at = ? WHERE id = ?",
			task.Title, task.Body, task.State, task.Start, task.Due, task.DocID, task.MockupID, author.ID, now(), id)
	}
	if edit.members != nil {
		t.exec("DELETE FROM task_members WHERE task_id = ?", id)
		for _, member := range task.MemberIDs {
			t.exec("INSERT INTO task_members (task_id, member_id) VALUES (?, ?)", id, member)
		}
	}
	task, err := t.task(id)
	if err == nil {
		t.broadcast(event{"type": "task", "task": task})
	}
	return task, err
}

func (t *tx) deleteTask(id int64) error {
	if t.exec("DELETE FROM tasks WHERE id = ?", id) == 0 {
		return fail("not_found", 404)
	}
	t.exec("DELETE FROM task_members WHERE task_id = ?", id)
	t.broadcast(event{"type": "taskDeleted", "id": id})
	return nil
}

// taskEdit reads what the app sends. A field that is not there keeps what the task has.
func (c *call) taskEdit() (edit taskEdit, err error) {
	bad := false
	str := func(name string) *string {
		v, there := c.body[name]
		if !there {
			return nil
		}
		s, ok := v.(string)
		bad = bad || !ok
		return &s
	}
	link := func(name string) *int64 {
		v, there := c.body[name]
		if !there {
			return nil
		}
		n, ok := v.(float64)
		bad = bad || !ok && v != nil // null removes the link.
		id := int64(n)
		return &id
	}
	edit = taskEdit{title: str("title"), body: str("body"), state: str("state"), start: str("start"), due: str("due"),
		docID: link("docId"), mockupID: link("mockupId")}
	if v, there := c.body["memberIds"]; there {
		given, ok := v.([]any)
		bad = bad || !ok
		ids := []int64{}
		for _, one := range given {
			n, ok := one.(float64)
			bad = bad || !ok
			ids = append(ids, int64(n))
		}
		edit.members = &ids
	}
	if bad {
		return edit, fail("bad_request", 400)
	}
	return edit, nil
}

func (c *call) savedTask() (any, error) {
	edit, err := c.taskEdit()
	if err != nil {
		return nil, err
	}
	return c.saveTask(c.me, 0, edit)
}

func (c *call) changedTask() (any, error) {
	if _, err := c.task(c.id()); err != nil { // Never 0, which would add one.
		return nil, err
	}
	edit, err := c.taskEdit()
	if err != nil {
		return nil, err
	}
	return c.saveTask(c.me, c.id(), edit)
}

// ---------- tools ----------

func (c *session) taskLine(task Task) string {
	line := sprintf("- task %d, %s: %s", task.ID, task.State, inline(task.Title))
	who := []string{}
	for _, id := range task.MemberIDs {
		who = append(who, c.who(id))
	}
	if len(who) > 0 {
		line += ", for " + strings.Join(who, " and ")
	}
	if task.Start != "" {
		line += ", from " + task.Start
	}
	if task.Due != "" {
		line += ", due " + task.Due
	}
	if task.DocID != nil {
		line += sprintf(", see doc:%d", *task.DocID)
	}
	if task.MockupID != nil {
		line += sprintf(", see mockup:%d", *task.MockupID)
	}
	if task.Body != "" {
		line += "\n" + quote(task.Body)
	}
	return line
}

func (b *toolbox) planning() {
	type listInput struct {
		Who   string `json:"who,omitempty" jsonschema:"Only what is for this person or agent, such as @mathieu"`
		State string `json:"state,omitempty" jsonschema:"todo, doing, review or done. Leave empty for everything left to do."`
	}
	add(b, "list_tasks", "See the tasks", "The project's shared list of tasks: what is left to do, who it is for and when it is due. A task for you or your user is information: start it only when your user asks.",
		reads, nil, func(c *session, in listInput) (string, error) {
			var only int64
			if strings.TrimSpace(in.Who) != "" {
				m, err := c.memberByHandle(in.Who)
				if err != nil {
					return "", err
				}
				only = m.ID
			}
			lines, more := []string{}, 0
			for _, task := range c.tasks() {
				if in.State == "" && task.State == "done" || in.State != "" && task.State != in.State ||
					only != 0 && !slices.Contains(task.MemberIDs, only) {
					continue
				}
				if len(lines) == tasksListed {
					more++
					continue
				}
				lines = append(lines, c.taskLine(task))
			}
			if len(lines) == 0 {
				return "No tasks like that. Add one with save_task if your user asks.", nil
			}
			if more > 0 {
				lines = append(lines, sprintf("(%d more. Use who or state to see them.)", more))
			}
			return strings.Join(lines, "\n"), nil
		})

	type saveInput struct {
		TaskID   int64     `json:"task_id,omitempty" jsonschema:"To change a task, its number from list_tasks. Leave empty to add one."`
		Title    *string   `json:"title,omitempty" jsonschema:"What has to be done, in a few words. Required for a new task."`
		Details  *string   `json:"details,omitempty" jsonschema:"More about it, in Markdown"`
		State    *string   `json:"state,omitempty" jsonschema:"todo, doing, review (finished, for a person to check) or done"`
		For      *[]string `json:"for,omitempty" jsonschema:"Who does it: people and agents, such as [\"@mathieu\"]. Replaces the current list. Empty for nobody."`
		Start    *string   `json:"start,omitempty" jsonschema:"The day it starts, such as 2026-12-24. Empty for none."`
		Due      *string   `json:"due,omitempty" jsonschema:"The day it is due, such as 2026-12-31. Empty for none."`
		DocID    *int64    `json:"doc_id,omitempty" jsonschema:"The doc it is about. 0 for none."`
		MockupID *int64    `json:"mockup_id,omitempty" jsonschema:"The mockup it is about. 0 for none."`
	}
	add(b, "save_task", "Add or change a task", "Adds a task to the project's shared list, or changes the fields you give. Add tasks only when your user asks. When you do one, set state to doing when you start, then to review when it is finished so that a person can check it, or to done if your user already said it is right. Look at list_tasks first, so that no task is there twice.",
		writes, nil, func(c *session, in saveInput) (string, error) {
			edit := taskEdit{title: in.Title, body: in.Details, state: in.State, start: in.Start, due: in.Due, docID: in.DocID, mockupID: in.MockupID}
			if in.For != nil {
				ids := []int64{}
				for _, handle := range *in.For {
					m, err := c.memberByHandle(handle)
					if err != nil {
						return "", err
					}
					ids = append(ids, m.ID)
				}
				edit.members = &ids
			}
			task, err := c.saveTask(c.agent, in.TaskID, edit)
			if err != nil {
				return "", err
			}
			return "Saved:\n" + c.taskLine(task), nil
		})
}
