import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const hustleUserStateTable = pgTable("hustle_user_state", {
  userId: text("user_id").primaryKey(),
  state: jsonb("state").$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertHustleUserStateSchema = createInsertSchema(hustleUserStateTable).omit({
  updatedAt: true,
});

export type InsertHustleUserState = z.infer<typeof insertHustleUserStateSchema>;
export type HustleUserState = typeof hustleUserStateTable.$inferSelect;
