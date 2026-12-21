// Stream one row at a time. Never retain call arguments, outputs or message bodies.
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    io::BufRead,
};

type Span = (i64, i64);
fn millis(row: &Value) -> Option<i64> {
    let t = chrono::DateTime::parse_from_rfc3339(row["timestamp"].as_str()?).ok()?;
    Some((t.timestamp_micros() as f64 / 1000.0).round_ties_even() as i64)
}
fn coverage(mut spans: Vec<Span>) -> i64 {
    spans.sort_unstable();
    let (mut total, mut end) = (0, 0);
    for (a, b) in spans {
        total += (b - a.max(end)).max(0);
        end = end.max(b);
    }
    total
}
#[derive(Default)]
struct Turn {
    id: String,
    start: i64,
    calls: HashMap<String, (i64, bool)>,
    active: HashMap<String, i64>,
    tools: Vec<Span>,
    waits: Vec<Span>,
    messages: Vec<Span>,
    agents: Vec<Span>,
    partial: bool,
}
impl Turn {
    fn item(&mut self, data: &Value) -> Option<()> {
        let item = &data["item"];
        match item["type"].as_str()? {
            "AgentMessage" => self.messages.push((
                data["started_at_ms"].as_i64()?,
                data["completed_at_ms"].as_i64()?,
            )),
            "SubAgentActivity" => {
                let when = data["completed_at_ms"].as_i64()?;
                if let Some(key) = item["agent_thread_id"].as_str().filter(|s| !s.is_empty()) {
                    match item["kind"].as_str()? {
                        "started" | "interacted" => {
                            self.active.entry(key.to_owned()).or_insert(when);
                        }
                        "completed" => {
                            if let Some(start) = self.active.remove(key) {
                                self.agents.push((start, when));
                            } else {
                                self.partial = true
                            }
                        }
                        _ => self.partial = true,
                    }
                } else {
                    self.partial = true
                }
            }
            _ => {}
        }
        Some(())
    }
    fn finish(self, end: i64, data: &Value) -> Option<Value> {
        let foreground: Vec<_> = self
            .tools
            .iter()
            .chain(&self.waits)
            .chain(&self.messages)
            .copied()
            .collect();
        if !self.calls.is_empty()
            || end < self.start
            || foreground
                .iter()
                .chain(&self.agents)
                .any(|&(a, b)| a < self.start || a > b || b > end)
        {
            return None;
        }
        Some(
            json!({"wall_ms":end-self.start,"tool_calls":self.tools.len(),"tool_ms":coverage(self.tools),"message_ms":coverage(self.messages),"agent_wait_ms":coverage(self.waits),"first_token_ms":data["time_to_first_token_ms"].as_u64(),"agent_active_ms":(!self.partial&&self.active.is_empty()).then(||coverage(self.agents)),"unattributed_ms":end-self.start-coverage(foreground)}),
        )
    }
}

pub(super) fn report(reader: impl BufRead) -> Option<Value> {
    let mut turns = VecDeque::new();
    let mut current: Option<Turn> = None;
    let mut excluded = 0;
    for line in reader.lines() {
        let row: Value = serde_json::from_str(&line.ok()?).ok()?;
        let channel = row["type"].as_str()?;
        if !matches!(channel, "response_item" | "event_msg") {
            continue;
        }
        let data = &row["payload"];
        let kind = data["type"].as_str()?;
        if channel == "event_msg" && kind == "task_started" {
            excluded += i64::from(current.is_some());
            current = Some(Turn {
                id: data["turn_id"].as_str()?.to_owned(),
                start: millis(&row)?,
                ..Turn::default()
            });
            continue;
        }
        let Some(turn) = current.as_mut() else {
            continue;
        };
        if channel == "response_item" {
            if !matches!(
                kind,
                "function_call"
                    | "custom_tool_call"
                    | "function_call_output"
                    | "custom_tool_call_output"
            ) {
                continue;
            }
            if data.get("turn_id").is_some_and(|v| v != &turn.id) {
                excluded += 1;
                current = None;
                continue;
            }
            let id = data["call_id"].as_str()?;
            if kind.ends_with("_output") {
                let Some((start, wait)) = turn.calls.remove(id) else {
                    excluded += 1;
                    current = None;
                    continue;
                };
                let bucket = if wait {
                    &mut turn.waits
                } else {
                    &mut turn.tools
                };
                bucket.push((start, millis(&row)?));
            } else if turn
                .calls
                .insert(
                    id.to_owned(),
                    (millis(&row)?, data.get("name")? == "wait_agent"),
                )
                .is_some()
            {
                return None;
            }
            continue;
        }
        if !matches!(kind, "item_completed" | "task_complete" | "turn_aborted") {
            continue;
        }
        if kind == "turn_aborted" || data["turn_id"] != turn.id {
            excluded += 1;
            current = None;
            continue;
        }
        if kind == "item_completed" {
            turn.item(data)?;
            continue;
        }
        if let Some(result) = current.take()?.finish(millis(&row)?, data) {
            if turns.len() == 10 {
                turns.pop_front();
            }
            turns.push_back(result);
        } else {
            excluded += 1;
        }
    }
    Some(json!({"turns":turns,"excluded":excluded}))
}
