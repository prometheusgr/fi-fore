import { UserPreferenceRepository } from "../repositories/UserPreferenceRepository";
import { STARTER_DEFAULTS_VERSION_KEY } from "./defaultCategoryBuckets";
import {
  FocusArea,
  QuestionnaireAnswers,
} from "../models/UserPreference";

/** Service for managing user preferences and onboarding state */
export class UserPreferenceService {
  constructor(private repository: UserPreferenceRepository) {}

  /** Check if user has completed onboarding */
  async hasCompletedOnboarding(): Promise<boolean> {
    const pref = await this.repository.findByKey("onboarding_completed");
    return pref?.preference_value === "true";
  }

  /** Get a preference value by key */
  async getPreference(key: string): Promise<string | null> {
    const pref = await this.repository.findByKey(key);
    return pref?.preference_value ?? null;
  }

  /** Set a preference value */
  async setPreference(key: string, value: string): Promise<void> {
    await this.repository.upsert(key, value);
  }

  /** Set a preference only when it has no value yet; true when it was set */
  async setPreferenceIfAbsent(key: string, value: string): Promise<boolean> {
    return this.repository.insertIfAbsent(key, value);
  }

  async clearPreference(key: string): Promise<void> {
    await this.repository.deleteByKey(key);
  }

  /** The starter defaults version this household was seeded at or last resolved */
  async getStarterDefaultsVersion(): Promise<number> {
    const stored = await this.getPreference(STARTER_DEFAULTS_VERSION_KEY);
    return stored === null ? 1 : Number(stored);
  }

  /** Save questionnaire answers and calculate user's primary focus */
  async saveOnboardingAnswers(
    answers: QuestionnaireAnswers,
  ): Promise<FocusArea> {
    // Calculate focus based on answers
    const focus = this.calculateFocus(answers);

    // Save answers as JSON
    await this.repository.upsert(
      "questionnaire_answers",
      JSON.stringify(answers),
    );

    // Save calculated focus
    await this.repository.upsert("primary_focus", focus);

    // Update default landing page based on focus
    const landingPage = this.getFocusLandingPage(focus);
    await this.repository.upsert("default_landing_page", landingPage);

    return focus;
  }

  /** Calculate user's primary focus from questionnaire answers */
  private calculateFocus(answers: QuestionnaireAnswers): FocusArea {
    const scores = {
      days: 0,
      months: 0,
      years: 0,
    };

    // Count votes for each focus area
    const answerValues = [answers.q1, answers.q2, answers.q3].filter(Boolean);

    for (const answer of answerValues) {
      if (answer === "A") scores.days++;
      else if (answer === "B") scores.months++;
      else if (answer === "C") scores.years++;
    }

    // Find the focus with the highest score
    if (scores.years > scores.months && scores.years > scores.days) {
      return "years";
    } else if (scores.months > scores.days && scores.months >= scores.years) {
      return "months";
    } else {
      // Default to days for ties or when days has most votes
      return "days";
    }
  }

  /** Get the landing page URL for a given focus area */
  private getFocusLandingPage(focus: FocusArea): string {
    switch (focus) {
      case "days":
        return "/days";
      case "months":
        return "/months";
      case "years":
        return "/years";
      default:
        return "/days";
    }
  }
}
