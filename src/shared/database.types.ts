/**
 * The database schema as TypeScript types, generated from supabase/migrations by
 * `npm run db:types` (needs the local Supabase stack). Do not edit by hand: CI
 * regenerates it and fails if this copy is out of date. The corrections the
 * generator cannot make are in database.ts.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      cosmetic_items: {
        Row: {
          id: string;
          kind: string;
          stat: string;
          threshold: number;
        };
        ComputedFields: never;
        Insert: {
          id: string;
          kind: string;
          stat: string;
          threshold: number;
        };
        Update: {
          id?: string;
          kind?: string;
          stat?: string;
          threshold?: number;
        };
        Relationships: [];
      };
      cosmetic_unlocks: {
        Row: {
          item: string;
          player: string;
          seen: boolean;
          unlocked_at: string;
        };
        ComputedFields: never;
        Insert: {
          item: string;
          player: string;
          seen?: boolean;
          unlocked_at?: string;
        };
        Update: {
          item?: string;
          player?: string;
          seen?: boolean;
          unlocked_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "cosmetic_unlocks_item_fkey";
            columns: ["item"];
            isOneToOne: false;
            referencedRelation: "cosmetic_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cosmetic_unlocks_player_fkey";
            columns: ["player"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      game_activity: {
        Row: {
          active_at: string;
          game_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          active_at?: string;
          game_id: string;
          user_id: string;
        };
        Update: {
          active_at?: string;
          game_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "game_activity_game_id_fkey";
            columns: ["game_id"];
            isOneToOne: false;
            referencedRelation: "games";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "game_activity_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      games: {
        Row: {
          clock_ms: NonNullable<Json>;
          code: string | null;
          created_at: string;
          created_by: string | null;
          dark: string | null;
          id: string;
          increment_ms: number;
          invited: string | null;
          light: string | null;
          match_game: number | null;
          match_id: string | null;
          mode: string;
          move_count: number;
          moves: NonNullable<Json>;
          next_game: string | null;
          rating_delta: Json | null;
          rematch_game: string | null;
          rematch_of: string | null;
          result: Json | null;
          status: string;
          to_move: number;
          turn_started_at: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          clock_ms?: NonNullable<Json>;
          code?: string | null;
          created_at?: string;
          created_by?: string | null;
          dark?: string | null;
          id?: string;
          increment_ms?: number;
          invited?: string | null;
          light?: string | null;
          match_game?: number | null;
          match_id?: string | null;
          mode?: string;
          move_count?: number;
          moves?: NonNullable<Json>;
          next_game?: string | null;
          rating_delta?: Json | null;
          rematch_game?: string | null;
          rematch_of?: string | null;
          result?: Json | null;
          status?: string;
          to_move?: number;
          turn_started_at?: string;
          updated_at?: string;
        };
        Update: {
          clock_ms?: NonNullable<Json>;
          code?: string | null;
          created_at?: string;
          created_by?: string | null;
          dark?: string | null;
          id?: string;
          increment_ms?: number;
          invited?: string | null;
          light?: string | null;
          match_game?: number | null;
          match_id?: string | null;
          mode?: string;
          move_count?: number;
          moves?: NonNullable<Json>;
          next_game?: string | null;
          rating_delta?: Json | null;
          rematch_game?: string | null;
          rematch_of?: string | null;
          result?: Json | null;
          status?: string;
          to_move?: number;
          turn_started_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "games_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "games_dark_fkey";
            columns: ["dark"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "games_invited_fkey";
            columns: ["invited"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "games_light_fkey";
            columns: ["light"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "games_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "games_next_game_fkey";
            columns: ["next_game"];
            isOneToOne: false;
            referencedRelation: "games";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "games_rematch_game_fkey";
            columns: ["rematch_game"];
            isOneToOne: false;
            referencedRelation: "games";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "games_rematch_of_fkey";
            columns: ["rematch_of"];
            isOneToOne: false;
            referencedRelation: "games";
            referencedColumns: ["id"];
          },
        ];
      };
      match_queue: {
        Row: {
          game_id: string | null;
          joined_at: string;
          mode: string;
          rating: number;
          seen_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          game_id?: string | null;
          joined_at?: string;
          mode: string;
          rating: number;
          seen_at?: string;
          user_id: string;
        };
        Update: {
          game_id?: string | null;
          joined_at?: string;
          mode?: string;
          rating?: number;
          seen_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "match_queue_game_id_fkey";
            columns: ["game_id"];
            isOneToOne: false;
            referencedRelation: "games";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "match_queue_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      matches: {
        Row: {
          a_first_side: number;
          created_at: string;
          current_game: string | null;
          games_played: number;
          id: string;
          player_a: string | null;
          player_b: string | null;
          points: NonNullable<Json>;
          rating_delta: Json | null;
          result: Json | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          a_first_side: number;
          created_at?: string;
          current_game?: string | null;
          games_played?: number;
          id?: string;
          player_a?: string | null;
          player_b?: string | null;
          points?: NonNullable<Json>;
          rating_delta?: Json | null;
          result?: Json | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          a_first_side?: number;
          created_at?: string;
          current_game?: string | null;
          games_played?: number;
          id?: string;
          player_a?: string | null;
          player_b?: string | null;
          points?: NonNullable<Json>;
          rating_delta?: Json | null;
          result?: Json | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "matches_current_game_fkey";
            columns: ["current_game"];
            isOneToOne: false;
            referencedRelation: "games";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_player_a_fkey";
            columns: ["player_a"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_player_b_fkey";
            columns: ["player_b"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      player_stats: {
        Row: {
          best_streak: number;
          bot_games: number;
          bot_wins_easy: number;
          bot_wins_hard: number;
          bot_wins_medium: number;
          current_streak: number;
          games_total: number | null;
          guest_merged: boolean;
          last_bot_game_at: string | null;
          online_games: number;
          online_wins: number;
          peak_rating: number;
          player_id: string;
          ranked_match_wins: number;
          ranked_matches: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          best_streak?: number;
          bot_games?: number;
          bot_wins_easy?: number;
          bot_wins_hard?: number;
          bot_wins_medium?: number;
          current_streak?: number;
          games_total?: never;
          guest_merged?: boolean;
          last_bot_game_at?: string | null;
          online_games?: number;
          online_wins?: number;
          peak_rating?: number;
          player_id: string;
          ranked_match_wins?: number;
          ranked_matches?: number;
          updated_at?: string;
        };
        Update: {
          best_streak?: number;
          bot_games?: number;
          bot_wins_easy?: number;
          bot_wins_hard?: number;
          bot_wins_medium?: number;
          current_streak?: number;
          games_total?: never;
          guest_merged?: boolean;
          last_bot_game_at?: string | null;
          online_games?: number;
          online_wins?: number;
          peak_rating?: number;
          player_id?: string;
          ranked_match_wins?: number;
          ranked_matches?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "player_stats_player_id_fkey";
            columns: ["player_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          draws: number;
          flair: string | null;
          games_played: number;
          id: string;
          losses: number;
          rating: number;
          title: string | null;
          username: string;
          wins: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          draws?: number;
          flair?: string | null;
          games_played?: number;
          id: string;
          losses?: number;
          rating?: number;
          title?: string | null;
          username: string;
          wins?: number;
        };
        Update: {
          created_at?: string;
          draws?: number;
          flair?: string | null;
          games_played?: number;
          id?: string;
          losses?: number;
          rating?: number;
          title?: string | null;
          username?: string;
          wins?: number;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_flair_fkey";
            columns: ["flair"];
            isOneToOne: false;
            referencedRelation: "cosmetic_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "profiles_title_fkey";
            columns: ["title"];
            isOneToOne: false;
            referencedRelation: "cosmetic_items";
            referencedColumns: ["id"];
          },
        ];
      };
      rate_limits: {
        Row: {
          bucket: string;
          hits: number;
          user_id: string;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          bucket: string;
          hits: number;
          user_id: string;
          window_start: string;
        };
        Update: {
          bucket?: string;
          hits?: number;
          user_id?: string;
          window_start?: string;
        };
        Relationships: [];
      };
      rating_history: {
        Row: {
          created_at: string;
          id: number;
          match_id: string;
          opponent: string | null;
          player: string;
          rating_after: number;
          rating_before: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: never;
          match_id: string;
          opponent?: string | null;
          player: string;
          rating_after: number;
          rating_before: number;
        };
        Update: {
          created_at?: string;
          id?: never;
          match_id?: string;
          opponent?: string | null;
          player?: string;
          rating_after?: number;
          rating_before?: number;
        };
        Relationships: [
          {
            foreignKeyName: "rating_history_match_id_fkey";
            columns: ["match_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "rating_history_opponent_fkey";
            columns: ["opponent"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "rating_history_player_fkey";
            columns: ["player"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      commit_game_change: {
        Args: {
          p_expected: number;
          p_game: string;
          p_match: Json;
          p_move: Json;
          p_result: Json;
          p_to_move: number;
        };
        Returns: {
          clock_ms: NonNullable<Json>;
          code: string | null;
          created_at: string;
          created_by: string | null;
          dark: string | null;
          id: string;
          increment_ms: number;
          invited: string | null;
          light: string | null;
          match_game: number | null;
          match_id: string | null;
          mode: string;
          move_count: number;
          moves: NonNullable<Json>;
          next_game: string | null;
          rating_delta: Json | null;
          rematch_game: string | null;
          rematch_of: string | null;
          result: Json | null;
          status: string;
          to_move: number;
          turn_started_at: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "games";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      commit_game_update: {
        Args: {
          p_expected: number;
          p_game: string;
          p_move: Json;
          p_result: Json;
          p_to_move: number;
        };
        Returns: {
          clock_ms: NonNullable<Json>;
          code: string | null;
          created_at: string;
          created_by: string | null;
          dark: string | null;
          id: string;
          increment_ms: number;
          invited: string | null;
          light: string | null;
          match_game: number | null;
          match_id: string | null;
          mode: string;
          move_count: number;
          moves: NonNullable<Json>;
          next_game: string | null;
          rating_delta: Json | null;
          rematch_game: string | null;
          rematch_of: string | null;
          result: Json | null;
          status: string;
          to_move: number;
          turn_started_at: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "games";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      delete_my_account: { Args: Record<PropertyKey, never>; Returns: undefined };
      elo_expected: { Args: { a: number; b: number }; Returns: number };
      ensure_player_stats: { Args: { p_player: string }; Returns: undefined };
      enter_queue: {
        Args: { p_mode: string; p_stale_ms: number; p_user: string };
        Returns: {
          game_id: string | null;
          joined_at: string;
          mode: string;
          rating: number;
          seen_at: string;
          user_id: string;
        };
        SetofOptions: {
          from: "*";
          to: "match_queue";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      equip_cosmetic: { Args: { p_item: string; p_kind: string }; Returns: undefined };
      grant_cosmetics: { Args: { p_player: string }; Returns: string[] };
      hit_rate_limit: {
        Args: { p_bucket: string; p_limit: number; p_user: string; p_window_seconds: number };
        Returns: boolean;
      };
      invite_code: { Args: { p_game: string }; Returns: string };
      mark_cosmetics_seen: { Args: Record<PropertyKey, never>; Returns: undefined };
      merge_guest_progress: {
        Args: { p_easy: number; p_games: number; p_hard: number; p_medium: number };
        Returns: string[];
      };
      offer_rematch: {
        Args: { p_offer: Json; p_old: string };
        Returns: {
          clock_ms: NonNullable<Json>;
          code: string | null;
          created_at: string;
          created_by: string | null;
          dark: string | null;
          id: string;
          increment_ms: number;
          invited: string | null;
          light: string | null;
          match_game: number | null;
          match_id: string | null;
          mode: string;
          move_count: number;
          moves: NonNullable<Json>;
          next_game: string | null;
          rating_delta: Json | null;
          rematch_game: string | null;
          rematch_of: string | null;
          result: Json | null;
          status: string;
          to_move: number;
          turn_started_at: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "games";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      pair_from_queue: {
        Args: {
          p_caller: string;
          p_caller_side: number;
          p_clock_ms: Json;
          p_increment_ms: number;
          p_mode: string;
          p_other: string;
        };
        Returns: {
          clock_ms: NonNullable<Json>;
          code: string | null;
          created_at: string;
          created_by: string | null;
          dark: string | null;
          id: string;
          increment_ms: number;
          invited: string | null;
          light: string | null;
          match_game: number | null;
          match_id: string | null;
          mode: string;
          move_count: number;
          moves: NonNullable<Json>;
          next_game: string | null;
          rating_delta: Json | null;
          rematch_game: string | null;
          rematch_of: string | null;
          result: Json | null;
          status: string;
          to_move: number;
          turn_started_at: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "games";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      queue_candidates: {
        Args: {
          p_limit: number;
          p_max: number;
          p_min: number;
          p_mode: string;
          p_stale_ms: number;
          p_user: string;
        };
        Returns: {
          game_id: string | null;
          joined_at: string;
          mode: string;
          rating: number;
          seen_at: string;
          user_id: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "match_queue";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      rate_match: { Args: { p_match: string; p_score: number }; Returns: Json };
      rate_pair: { Args: { p_score: number; p_x: string; p_y: string }; Returns: Json };
      rating_gains: {
        Args: { p_from: string; p_limit: number; p_min_matches: number; p_to: string };
        Returns: {
          gain: number;
          matches: number;
          place: number;
          player: string;
        }[];
      };
      rating_k: { Args: { p_matches: number }; Returns: number };
      record_bot_game: { Args: { p_level: string; p_won: boolean }; Returns: string[] };
      record_match_result: { Args: { p_player: string; p_won: boolean }; Returns: undefined };
      season_trophies: {
        Args: { p_players: string[] };
        Returns: {
          place: number;
          player: string;
          season: string;
        }[];
      };
      start_game: {
        Args: { p_game: string; p_seat: string; p_user: string };
        Returns: {
          clock_ms: NonNullable<Json>;
          code: string | null;
          created_at: string;
          created_by: string | null;
          dark: string | null;
          id: string;
          increment_ms: number;
          invited: string | null;
          light: string | null;
          match_game: number | null;
          match_id: string | null;
          mode: string;
          move_count: number;
          moves: NonNullable<Json>;
          next_game: string | null;
          rating_delta: Json | null;
          rematch_game: string | null;
          rematch_of: string | null;
          result: Json | null;
          status: string;
          to_move: number;
          turn_started_at: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "games";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      touch_game_activity: { Args: { p_game: string; p_user: string }; Returns: undefined };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
