import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { FeedbackRepository } from "../web/server/src/repositories/feedbackRepository.js";

describe("Phase 15: Feedback & Testimonials System", () => {
  let db: Database.Database;
  let feedbackRepo: FeedbackRepository;

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    feedbackRepo = new FeedbackRepository(db);
  });

  afterEach(() => {
    try {
      db.close();
    } catch {}
  });

  it("creates user feedback with valid 1-5 star ratings", () => {
    const created = feedbackRepo.create({
      rating: 5,
      comment: "Aplikasi sangat cepat dan hemat RAM!",
      display_name: "Budi Santoso",
      platform: "win32",
      app_version: "1.0.0",
    });

    expect(created.id).toBeDefined();
    expect(created.rating).toBe(5);
    expect(created.comment).toBe("Aplikasi sangat cepat dan hemat RAM!");
    expect(created.display_name).toBe("Budi Santoso");
    expect(created.status).toBe("NEW");
    expect(created.is_featured).toBe(false);
  });

  it("clamps star ratings to 1..5 range properly", () => {
    const minClamped = feedbackRepo.create({
      rating: 0,
      comment: "Zero star clamped to 1",
    });
    expect(minClamped.rating).toBe(1);

    const maxClamped = feedbackRepo.create({
      rating: 6,
      comment: "Six stars clamped to 5",
    });
    expect(maxClamped.rating).toBe(5);
  });

  it("filters feedbacks by rating and calculates average", () => {
    feedbackRepo.create({ rating: 4, comment: "Bagus sekali", display_name: "User 4" });
    feedbackRepo.create({ rating: 5, comment: "Sempurna", display_name: "User 5" });

    const result = feedbackRepo.listAll({ limit: 50 });
    expect(result.total).toBe(2);
    expect(result.averageRating).toBe(4.5);

    const fivesOnly = feedbackRepo.listAll({ rating: 5 });
    expect(fivesOnly.items.length).toBe(1);
    expect(fivesOnly.items[0].rating).toBe(5);
  });

  it("moderates feedback and toggles featured testimonials", () => {
    const testFeedback = feedbackRepo.create({
      rating: 5,
      comment: "Fitur sleeping tab sangat berguna!",
      display_name: "Developer Pro",
    });

    // Before approval / featuring
    const initialTestimonials = feedbackRepo.listPublicTestimonials();
    expect(initialTestimonials.some((t) => t.id === testFeedback.id)).toBe(false);

    // Admin approves and features
    const updated = feedbackRepo.update(testFeedback.id, {
      status: "APPROVED",
      is_featured: true,
    });
    expect(updated).not.toBeNull();
    expect(updated?.status).toBe("APPROVED");
    expect(updated?.is_featured).toBe(true);

    // After featuring
    const afterTestimonials = feedbackRepo.listPublicTestimonials();
    const featuredItem = afterTestimonials.find((t) => t.id === testFeedback.id);
    expect(featuredItem).toBeDefined();
    expect(featuredItem?.display_name).toBe("Developer Pro");
    expect(featuredItem?.comment).toBe("Fitur sleeping tab sangat berguna!");
    expect(featuredItem?.rating).toBe(5);

    // Admin revokes featured
    feedbackRepo.update(testFeedback.id, {
      is_featured: false,
    });
    const finalTestimonials = feedbackRepo.listPublicTestimonials();
    expect(finalTestimonials.some((t) => t.id === testFeedback.id)).toBe(false);
  });

  it("validates client anti-spam milestone logic", () => {
    interface FeedbackLocalState {
      hasSubmitted: boolean;
      snoozeUntil: number;
      actionCount: number;
    }

    const shouldPrompt = (state: FeedbackLocalState, now: number) => {
      if (state.hasSubmitted) return false;
      if (now < state.snoozeUntil) return false;
      return state.actionCount >= 3;
    };

    const now = 1700000000000;

    // Fresh install, 0 actions -> do not prompt
    expect(shouldPrompt({ hasSubmitted: false, snoozeUntil: 0, actionCount: 0 }, now)).toBe(false);

    // 2 actions -> not yet reached milestone
    expect(shouldPrompt({ hasSubmitted: false, snoozeUntil: 0, actionCount: 2 }, now)).toBe(false);

    // 3 actions -> prompt!
    expect(shouldPrompt({ hasSubmitted: false, snoozeUntil: 0, actionCount: 3 }, now)).toBe(true);

    // Snoozed for 7 days -> do not prompt while snoozed
    expect(shouldPrompt({ hasSubmitted: false, snoozeUntil: now + 7 * 86400000, actionCount: 5 }, now)).toBe(false);

    // After snooze period expires -> prompt again
    expect(shouldPrompt({ hasSubmitted: false, snoozeUntil: now - 1000, actionCount: 5 }, now)).toBe(true);

    // Already submitted review -> never prompt again
    expect(shouldPrompt({ hasSubmitted: true, snoozeUntil: 0, actionCount: 10 }, now)).toBe(false);
  });
});
