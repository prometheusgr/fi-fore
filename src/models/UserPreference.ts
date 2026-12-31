/** User Preference model */
export interface UserPreference {
  id: number;
  preference_key: string;
  preference_value: string;
  display_name: string | null;
  description: string | null;
  created_at: string;
  updated_at: string;
}

/** Focus area types for user's primary financial focus */
export type FocusArea = "days" | "months" | "years";

/** Questionnaire answers structure */
export interface QuestionnaireAnswers {
  q1: "A" | "B" | "C";
  q2: "A" | "B" | "C";
  q3?: "A" | "B" | "C"; // Optional third question
}
