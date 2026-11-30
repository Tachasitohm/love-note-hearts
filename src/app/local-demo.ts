import { levelRules, maxLevel } from './levels';

type Role = 'owner' | 'player';

const storageKey = 'baby-arcade-local-demo';

function freshState() {
  return {
    hearts: 5,
    levels: {} as Record<string, number>,
    best: {} as Record<string, number>,
    unlocked: false,
    questions: [{ id: 1, prompt: 'วันนี้มีเรื่องอะไรที่ทำให้เบบี๋ยิ้ม?' }],
    answers: [] as { questionId?: number; prompt: string; answer: string; created_at: string }[],
    logins: [] as { role: Role; created_at: string }[],
  };
}

export class LocalDemo {
  private role: Role = 'player';
  private activeLevel = 1;
  private activeGame = '';
  private state = freshState();

  constructor() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        this.state = { ...freshState(), ...JSON.parse(saved) };
        for (const answer of this.state.answers) {
          answer.questionId ??= this.state.questions.find(question => question.prompt === answer.prompt)?.id;
        }
      }
    } catch {
      // Demo still works when browser storage is unavailable.
    }
  }

  enter(role: Role): void {
    this.role = role;
    this.activeGame = '';
  }

  call(action: string, payload: Record<string, unknown>) {
    const now = new Date().toISOString();
    const state = this.state;
    let won: boolean | null = null;
    if (action === 'login') state.logins.unshift({ role: this.role, created_at: now });
    if (this.role === 'owner') {
      if (action === 'add_question') {
        state.questions.push({ id: state.questions.length + 1, prompt: String(payload['prompt']).trim() });
      }
      if (action === 'edit_question') {
        const item = state.questions.find(question => question.id === payload['question']);
        if (item) item.prompt = String(payload['prompt']).trim();
      }
      this.save();
      const offset = Number(payload['offset'] ?? 0);
      return { role: this.role, questions: [...state.questions].reverse(),
        answers: state.answers.slice(offset, offset + 100), logins: state.logins.slice(offset, offset + 100) };
    }

    if (action === 'start') {
      this.activeGame = state.hearts ? String(payload['game']) : '';
      this.activeLevel = state.levels[this.activeGame] ?? 1;
    }
    if (action === 'finish' && this.activeGame) {
      const score = Number(payload['score']);
      const rules = levelRules(this.activeLevel);
      const goals: Record<string, number> = { match: rules.pairs * 10,
        tap: rules.tapGoal, sequence: rules.sequenceGoal, math: rules.mathGoal };
      won = score >= goals[this.activeGame];
      if (won) state.levels[this.activeGame] = Math.min(maxLevel, this.activeLevel + 1);
      if (!won) state.hearts = Math.max(0, state.hearts - 1);
      state.best[this.activeGame] = Math.max(score, state.best[this.activeGame] ?? 0);
      state.unlocked ||= this.activeGame === 'match' && won;
      this.activeGame = '';
    }
    const question = state.hearts === 0
      ? state.questions.find(item => !state.answers.some(answer => answer.questionId === item.id)) ?? null
      : null;
    if (action === 'answer' && question && payload['question'] === question.id) {
      state.answers.unshift({ questionId: question.id, prompt: question.prompt, answer: String(payload['answer']), created_at: now });
      state.hearts++;
    }
    this.save();
    return { role: this.role, hearts: state.hearts, best: state.best, unlocked: state.unlocked,
      active: Boolean(this.activeGame), level: this.activeLevel, levels: state.levels, won, question };
  }

  private save(): void {
    try { localStorage.setItem(storageKey, JSON.stringify(this.state)); } catch { /* optional in demo */ }
  }
}
