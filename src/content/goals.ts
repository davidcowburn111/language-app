/**
 * Ready-made goals. Each picks prompts from the library (by category and level) and puts them in
 * teaching order. A goal stores its resolved list when it's created, so later library changes never
 * shift an existing goal. Template ids are stable (tests check them).
 */
import { PROMPTS, teachingOrder, type Prompt, type PromptLevel } from './prompts';

export interface GoalTemplate {
  id: string;
  title: string;
  description: string;
  categories: string[];
  maxLevel: 1 | 2 | 3;
  /** Extra prompt ids from other categories. */
  plus?: string[];
  /** Suggested length in weeks (sets the default target date). */
  weeks: number;
}

export const GOAL_TEMPLATES: GoalTemplate[] = [
  {
    id: 'family-chat',
    title: 'Greet and chat with family',
    description: 'Greetings, family words, feelings and the simple questions you need for a warm first conversation with relatives.',
    categories: ['greet', 'people', 'feel', 'questions'],
    maxLevel: 1,
    plus: ['food.have_you_eaten', 'food.im_hungry', 'me.my_name_is', 'me.i_am_learning', 'talk.i_dont_understand', 'talk.say_again'],
    weeks: 4,
  },
  {
    id: 'about-me',
    title: 'Talk about yourself',
    description: 'Introduce yourself, say where you’re from and what you like, and ask the same back.',
    categories: ['me', 'greet'],
    maxLevel: 2,
    plus: ['people.family', 'people.mother', 'people.father', 'verbs.like', 'verbs.work'],
    weeks: 3,
  },
  {
    id: 'food-market',
    title: 'Food and the market',
    description: 'Ask for food at home, praise the cook, and buy things at the market.',
    categories: ['food', 'shop'],
    maxLevel: 2,
    plus: ['numbers.one', 'numbers.two', 'numbers.three', 'numbers.five', 'numbers.ten', 'places.market'],
    weeks: 4,
  },
  {
    id: 'getting-around',
    title: 'Getting around',
    description: 'Directions, places and travel, so you can find your way and ask for help.',
    categories: ['places', 'travel'],
    maxLevel: 2,
    plus: ['questions.where', 'questions.how', 'talk.speak_slowly', 'talk.i_dont_understand'],
    weeks: 4,
  },
  {
    id: 'numbers-time',
    title: 'Numbers and time',
    description: 'Count, tell the time, and talk about days of the week.',
    categories: ['numbers', 'time'],
    maxLevel: 2,
    weeks: 3,
  },
  {
    id: 'visit-ready',
    title: 'Ready for a visit or festival',
    description: 'Everything for a family visit: greetings, blessings, food, feelings and festival wishes.',
    categories: ['greet', 'people', 'food', 'feel', 'culture'],
    maxLevel: 2,
    weeks: 8,
  },
  {
    id: 'everyday-conversation',
    title: 'Everyday conversation',
    description: 'The phrases that keep a conversation going: understanding, asking, reacting and everyday actions.',
    categories: ['talk', 'questions', 'verbs', 'home'],
    maxLevel: 2,
    weeks: 8,
  },
];

export const TEMPLATE_BY_ID: ReadonlyMap<string, GoalTemplate> = new Map(GOAL_TEMPLATES.map((t) => [t.id, t]));

export function templatePrompts(t: GoalTemplate): Prompt[] {
  const plus = new Set(t.plus ?? []);
  return teachingOrder(PROMPTS.filter((p) => (t.categories.includes(p.category) && p.level <= t.maxLevel) || plus.has(p.id)));
}

/** Goal items for a template: prompt ids in teaching order. */
export function templateItems(t: GoalTemplate): string[] {
  return templatePrompts(t).map((p) => p.id);
}

/** Goal items chosen by category (custom goals), in teaching order. */
export function categoryItems(categories: string[], maxLevel: PromptLevel): string[] {
  return teachingOrder(PROMPTS.filter((p) => categories.includes(p.category) && p.level <= maxLevel)).map((p) => p.id);
}
