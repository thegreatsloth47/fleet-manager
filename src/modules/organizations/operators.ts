import type { Database } from "@/lib/supabase/database.types";

type Tables = Database["public"]["Tables"];
export type Operator = Pick<
  Tables["operators"]["Row"],
  "id" | "name" | "member_user_id" | "archived_at"
>;
export type OperatorIdentityEvent = Omit<
  Tables["operator_identity_events"]["Row"],
  "organization_id" | "operator_id"
>;
