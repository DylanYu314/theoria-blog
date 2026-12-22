# 0006 — Private posts: who can read one, and what "private" does not cover

## Status

**Accepted — 2026-12-22.** Built the same day (#409).

## Context

I want to write about my life, a year at a time, and keep some of it to myself. Some of it I
want to open on a date, maybe ten years away.

A draft is hidden too, but it means *unfinished*. It sits among the abandoned ones, its first
button is Publish, and a preview link can show it to anybody.

## Decision

- **A status of its own, `private`.** Every public query already asks for `published`, so a
  private post is hidden by the rule that hides drafts, and not by a second one that could
  drift from it. Its address gives a stranger the same bytes as one that never existed.
- **No preview links.** One made while the post was a draft stops working.
- **I read it at `/admin/posts/<id>/read`**, behind my passkey, and turn to the next one in
  its folder. A reader of the same folder is never told that anything was left out.
- **The date is `scheduled_for`, and the job that publishes scheduled posts opens it.** No
  date means never. A post scheduled for tomorrow and then made private loses its date.
- ⛔ **On a private post the first button keeps it private.** Making it public is another
  button, and it asks.

## Consequences

- ⛔ **It is private from readers, not encrypted.** The words are plain text in the database on
  my droplet and in its backups in R2, and the monthly drill opens a backup on GitHub's
  machine. Anyone who gets into those accounts can read them. Encrypting would mean a second
  password, no search, no opening by itself, and losing everything if I forget it.
- ⚠️ **A picture is not private.** It is at `img.yoursite.example`, at an address nobody can guess and
  no page shows, but it opens for anyone who has it. Hiding them needs a second bucket and
  pictures served through the container. If I want that, it is a new decision.
- ⚠️ **Opening in ten years needs the site to be running in ten years.** The date is a row in
  the database, so it survives a new server and a restored backup. If the site is down on the
  day, the post opens when it is back.
- Making a public post private takes it down. It cannot take back what somebody has read.

## Related

- #409 · #318 the scheduler · #319 preview links · ADR-0004 folders, tags and categories
