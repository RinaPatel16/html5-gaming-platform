-- Support centre (OPS-005): tickets with structured bug reports and a reply thread.
CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('bug','game','account','privacy','idea','other')),
  subject text NOT NULL,
  game_id uuid REFERENCES games(id) ON DELETE SET NULL,
  bug jsonb,                 -- { steps, expected, actual, device: { browser, os, viewport, lite, online } }
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','waiting','resolved')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_tickets_user ON support_tickets(user_id, created_at DESC);
CREATE INDEX support_tickets_status ON support_tickets(status, updated_at);
CREATE TABLE support_messages (
  id bigserial PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_id uuid REFERENCES users(id) ON DELETE SET NULL,
  staff boolean NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_messages_ticket ON support_messages(ticket_id, id);
