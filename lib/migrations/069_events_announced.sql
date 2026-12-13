-- "Evenimente noi" (lib/notifications.js announceNewEvents): the team is told about new events
-- once, a few minutes after the last one was added, in one notice for the whole batch.
-- announced_at: when that notice went out (or when the event was found not worth telling: a
-- template, a past date, already live). The events that exist today count as announced, so
-- the first deploy tells nobody about the old ones.
ALTER TABLE events ADD COLUMN announced_at INTEGER;
UPDATE events SET announced_at = created_at;
