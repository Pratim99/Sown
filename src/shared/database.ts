/**
 * The database types the code uses: the generated schema (database.types.ts)
 * with the few corrections the generator cannot make, plus a helper for
 * passing typed objects to JSON columns and arguments.
 *
 * Give every Supabase client this type (`SupabaseClient<AppDatabase>`), so a
 * renamed column, a dropped function or a wrong argument fails the type check
 * instead of failing at runtime.
 */
import type { Database, Json } from './database.types';

type Functions = Database['public']['Functions'];

/** `T` with the properties named in `K` also allowed to be null. */
type NullableArgs<T, K extends keyof T> = Omit<T, K> & { [P in K]: T[P] | null };

/** Function `F` with the arguments named in `K` made nullable. */
type WithNullableArgs<F extends keyof Functions, K extends keyof Functions[F]['Args']> =
  Omit<Functions[F], 'Args'> & { Args: NullableArgs<Functions[F]['Args'], K> };

/**
 * SQL function arguments that accept NULL on purpose. The generator types
 * every argument as required and non-null, so each one is listed here, with
 * what NULL means:
 * - queue_candidates p_min / p_max: no rating bound (casual searches);
 * - equip_cosmetic p_item: clear that slot.
 */
type NullableFunctionArgs = {
  queue_candidates: WithNullableArgs<'queue_candidates', 'p_min' | 'p_max'>;
  equip_cosmetic: WithNullableArgs<'equip_cosmetic', 'p_item'>;
};

/** The generated schema with the corrections above applied. */
export type AppDatabase = Omit<Database, 'public'> & {
  public: Omit<Database['public'], 'Functions'> & {
    Functions: Omit<Functions, keyof NullableFunctionArgs> & NullableFunctionArgs;
  };
};

/**
 * Passes a typed value (a move, a result, a match update) to a JSON column or
 * argument. TypeScript interfaces have no index signature, so they never
 * match the generated `Json` type even when they hold only plain data. Only
 * pass plain data: numbers, strings, booleans, null, arrays and objects.
 */
export function asJson(value: unknown): Json {
  return value as Json;
}

/**
 * Turns a row the database returned into the app's own type for it. The row
 * must carry every field of `App`, so a renamed column, a column missing from
 * the select list or a misspelt one fails the type check. Only the column
 * types are taken on trust: JSON columns hold the app's shapes (moves,
 * results, points) and text columns hold its unions (status, mode).
 */
export function fromRow<App>(row: { [K in keyof App]-?: unknown }): App {
  return row as App;
}
