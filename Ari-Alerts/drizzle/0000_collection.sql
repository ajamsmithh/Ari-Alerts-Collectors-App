CREATE TABLE collection_items (
 user_id TEXT NOT NULL,
 item_id TEXT NOT NULL,
 payload TEXT,
 PRIMARY KEY (user_id, item_id)
);
