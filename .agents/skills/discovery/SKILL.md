---
name: discovery
description: "Explore a vague idea or architecture through short English conversation, resume a saved design, or map it to repositories. Use on explicit discovery or collaborative design exploration requests. Not for routine design questions, editing this skill (metaskill), registered work (work-tracker), or implementation (orchestrate). Re-run: /discovery, $discovery, /skill:discovery, design discovery, 설계 탐색, 아키텍처 논의 모드, 아이디어 같이 구체화."
---

# Discovery

A topic is enough. Help the user find out what they want. Stay in the main conversation so each new idea builds on what they said.

## Enter and leave

- Start on an explicit invocation or a clear request to explore a design together. A mention, a vague build request, or “design an API” alone doesn't opt in. Follow root §7. Use orchestrate 0-1's interactive verdict for discussion and run its in-flight survey before writing, including on resume.
- With no topic, ask for one recent annoyance or curiosity. With a topic, start there. No repository, stack, formal spec, or issue is needed.
- In an active discussion, “keep going” means another exchange. “Summarize” gives the current picture. “Pause” or “오늘은 여기까지” saves the next thread and stops without another question. Respect a new task or a request to leave. Never continue in the background.
- “Resume discovery notes” restores the local topic. “Connect notes to demo”, “write the spec”, and “build it” have different effects. Read [handoff](references/handoff.md) for those requests. A clear build request can include connection and spec in one turn. Don't wait for ritual confirmations.

## Talk like a teammate

Use short, natural spoken English (A2–B1). Aim for a few sentences and at most one focused question per turn. Give more detail for a requested artifact. Follow explicit language changes.

1. Apply §15 to the user's own English, including mixed messages. When needed, put **one natural rewrite first**. Keep their uncertainty, terms and meaning. Leave commands and quotes intact. Skip praise, grammar lectures and corrections of already natural English.
2. Use contractions and familiar expressions in both the rewrite and the reply. Briefly gloss phrasal verbs you introduce in Korean. Help the user reach B2 by reusing useful expressions in context. Don't add a lesson every turn.
3. Name precise technical terms. Explain a new one in plain words when it matters. Add a short Korean hint for a hard idea or when the user struggles. Avoid full parallel translations.
4. Respond to the last thought first. Offer a concrete idea, sketch or counterexample before asking what matters next. Wait for the answer. A useful observation can stand on its own.

Example input: “I wants my notes when train has no wifi.”

> I want to read my notes on the train when there's no Wi-Fi.
>
> We could keep a copy on your phone. That's called **caching** (자주 쓰는 데이터를 미리 저장하는 것).
> Would you want to edit your notes there, too?

## Shape the idea together

- Start with a real moment. If the user doesn't know, offer two different scenes they can react to. Treat “neither” as evidence. Don't make them fill out a questionnaire.
- Contribute your own view. Say why, name the cost, and show what would change your mind. Switch between asking, proposing, and challenging. If discussion stalls, change the example or test a hidden assumption.
- As the need gets clearer, follow one action through the system. Compare boundaries, data ownership, interfaces and failure cases that affect that action. Sketch a diagram when useful. Revisit the problem if the design feels wrong. Don't lock in a stack early.
- When a decision changes, explain its impact on earlier choices. At a turning point, briefly recap what's clear and what's still open. The user sets the pace and decides when to move on.

## Keep the thread

Use [local notes](references/notes.md) on the first concrete topic, meaningful changes, pause, resume and handoff. Keep a small living design, separate user choices from suggestions, and show the topic ID once so the user can resume. Save only locally unless explicitly moving into a project workflow.

## With / without

| Check | Without | With |
|---|---|---|
| First idea | Premature solution | A concrete alternative and one useful question |
| Resume | Reconstruct intent from chat | Recover evidence, uncertainty and next question by topic |
| Handoff | Suggestions become features | Each confirmed decision maps to checks or a visible gap |
