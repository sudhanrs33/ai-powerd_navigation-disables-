import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/client.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';

const router = Router();

const phraseSchema = z.object({
  phrase: z.string().min(2).max(240),
  category: z.string().min(2).max(40).default('PERSONAL'),
  isQuickButton: z.boolean().default(true),
});

const suggestSchema = z.object({
  draft: z.string().min(1).max(300),
  context: z.string().max(120).optional(),
});

function generatePhraseSuggestions(draft: string): string[] {
  const clean = draft.trim();
  const lower = clean.toLowerCase();
  const suggestions: string[] = [];

  if (lower.includes('hospital') || lower.includes('doctor') || lower.includes('medical')) {
    suggestions.push(
      'I need assistance. Please help me reach the nearest hospital.',
      'I need medical assistance right away. Could you please help me or call for support?'
    );
  }
  if (lower.includes('bus') || lower.includes('train') || lower.includes('station') || lower.includes('transit')) {
    suggestions.push(
      'Excuse me, I need help reaching the nearest bus or transit station.',
      'Could you please point me toward the accessible entrance for public transit?'
    );
  }
  if (lower.includes('restroom') || lower.includes('toilet') || lower.includes('bathroom')) {
    suggestions.push(
      'Excuse me, where is the nearest accessible restroom?',
      'Could you please guide me to an accessible bathroom?'
    );
  }
  if (lower.includes('wait') || lower.includes('slow')) {
    suggestions.push(
      'Please wait a moment while I type my message.',
      'Please give me a few seconds — I communicate using text.'
    );
  }
  if (lower.includes('water') || lower.includes('food') || lower.includes('hungry') || lower.includes('thirsty')) {
    suggestions.push(
      'Excuse me, could you help me find drinking water or food nearby?',
      'I would like to order water or food. Thank you for your patience.'
    );
  }
  if (lower.includes('call') || lower.includes('phone') || lower.includes('family')) {
    suggestions.push(
      'Could you please help me call my trusted contact?',
      'I cannot speak right now. Please help me contact someone using this phone number.'
    );
  }
  if (lower.includes('lost') || lower.includes('direction') || lower.includes('where') || lower.includes('reach')) {
    suggestions.push(
      `Excuse me, I need directions. Can you help me reach: ${clean.replace(/^(need|want|help|find|where)\s+/i, '')}?`,
      'I am trying to reach this location shown on my screen. Could you point me in the right direction?'
    );
  }

  if (suggestions.length === 0) {
    const capitalized = clean.charAt(0).toUpperCase() + clean.slice(1);
    const punctuated = /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
    suggestions.push(
      `Excuse me, I communicate using text. ${punctuated}`,
      `I need assistance: ${punctuated} Thank you for your help.`,
      `Please communicate with me using text. ${punctuated}`
    );
  }

  return [...new Set(suggestions)].slice(0, 3);
}

router.get('/phrases', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const phrases = await db.listSavedPhrases(req.auth!.userId);
    res.json({ phrases });
  } catch (err) {
    next(err);
  }
});

router.post('/phrases', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = phraseSchema.parse(req.body);
    const db = getDb();
    const phrase = await db.createSavedPhrase({
      userId: req.auth!.userId,
      phrase: data.phrase,
      category: data.category,
      isQuickButton: data.isQuickButton,
    });
    res.status(201).json({ phrase });
  } catch (err) {
    next(err);
  }
});

router.delete('/phrases/:id', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const deleted = await db.deleteSavedPhrase(
      String(req.params.id),
      req.auth!.userId
    );
    if (!deleted) {
      throw new HttpError(404, 'Saved phrase not found.');
    }
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.post('/suggest', (req, res, next) => {
  try {
    const data = suggestSchema.parse(req.body);
    const suggestions = generatePhraseSuggestions(data.draft);
    res.json({
      draft: data.draft,
      suggestions,
      requiresUserConfirmation: true,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
