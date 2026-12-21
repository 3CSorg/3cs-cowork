package main

// Waiting is what needs a person's attention. Discussions that ran out of messages are in their rooms.
type Waiting struct {
	// Open questions for them or their agents.
	Questions []Message `json:"questions"`
	// Answers to their own questions, in rooms they have not opened since.
	Answers []Answered `json:"answers"`
}

func (t *tx) waiting(me Member) (Waiting, error) {
	w := Waiting{Answers: []Answered{}, Questions: t.messages(`WHERE m.id IN (SELECT a.message_id FROM asks a
		JOIN members agent ON agent.id = a.agent_id WHERE a.status = 'open' AND a.kind = 'question' AND a.asker_id <> ?1
		AND agent.removed_at IS NULL AND COALESCE(agent.owner_id, agent.id) = ?1) AND `+visible+` ORDER BY m.id LIMIT 50`, me.ID)}
	pairs := list(t, func(scan scanner) (p [2]int64) {
		scan(&p[0], &p[1])
		return p
	}, `SELECT a.message_id, a.answer_id FROM asks a JOIN messages m ON m.id = a.answer_id
		JOIN messages q ON q.id = a.message_id AND q.deleted_at IS NULL
		LEFT JOIN reads r ON r.room_id = m.room_id AND r.member_id = ?1
		WHERE a.asker_id = ?1 AND a.status = 'answered' AND m.author_id <> ?1 AND m.id > COALESCE(r.last_id, 0)
		ORDER BY m.id DESC LIMIT 50`, me.ID)
	for _, p := range pairs {
		question, err := t.message(me, p[0])
		if err != nil {
			return w, err
		}
		answer, err := t.message(me, p[1])
		if err != nil {
			return w, err
		}
		w.Answers = append(w.Answers, Answered{Question: question, Answer: answer})
	}
	return w, nil
}
