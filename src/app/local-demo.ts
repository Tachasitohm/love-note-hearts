import { levelRules, maxLevel } from './levels';

type Role = 'owner' | 'player';

const hour = 60 * 60 * 1000;
const thaiOffset = 7 * hour;
const day = 24 * hour;

function nextThaiMidnight(time: number): number {
  return (Math.floor((time + thaiOffset) / day) + 1) * day - thaiOffset;
}

function freshState() {
  return {
    hearts: 5,
    heartRefillDueAt: null as number | null,
    levels: {} as Record<string, number>,
    best: {} as Record<string, number>,
    unlocked: false,
    encouragementRepeat: true,
    encouragementConsecutiveViews: 2,
    encouragementSeen: [] as number[],
    encouragements: [] as { id: number; body: string; image_url?: string | null }[],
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

  constructor(private readonly storageKey = 'baby-arcade-local-demo', preview = false) {
    if (preview) {
      this.state.encouragements = [{ id: 1, body: 'วันนี้เก่งมากแล้วนะ 💗' }];
    }
  }

  private loadLatest(): void {
    try {
      const saved = localStorage.getItem(this.storageKey);
      this.state = saved ? { ...freshState(), ...JSON.parse(saved) } : this.state;
      if (saved) {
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
    this.loadLatest();
    const now = new Date().toISOString();
    const state = this.state;
    let won: boolean | null = null;
    const clock = Date.now();
    if (state.heartRefillDueAt !== null && state.heartRefillDueAt <= clock) {
      state.hearts = 5;
      state.heartRefillDueAt = null;
    }
    const heartsBefore = state.hearts;
    if (action === 'login') state.logins.unshift({ role: this.role, created_at: now });
    if (this.role === 'owner') {
      if (action === 'reset_player_hearts') {
        state.hearts = 5;
        state.heartRefillDueAt = null;
      }
      if (action === 'add_question') {
        state.questions.push({ id: state.questions.length + 1, prompt: String(payload['prompt']).trim() });
      }
      if (action === 'add_encouragement') {
        state.encouragements.push({ id: Math.max(0, ...state.encouragements.map(message => message.id), ...state.encouragementSeen) + 1, body: String(payload['body']).trim(), image_url: typeof payload['imageUrl'] === 'string' ? payload['imageUrl'] : null });
        try { localStorage.setItem(this.storageKey, JSON.stringify(state)); }
        catch {
          state.encouragements.pop();
          throw new Error('บันทึกไม่สำเร็จ พื้นที่โหมดทดลองอาจเต็ม กรุณาลองใช้รูปขนาดเล็กลง');
        }
      }
      if (action === 'delete_encouragement') {
        state.encouragements = state.encouragements.filter(item => item.id !== payload['id']);
      }
      if (action === 'set_encouragement_repeat') state.encouragementRepeat = payload['repeat'] === true;
      if (action === 'edit_question') {
        const item = state.questions.find(question => question.id === payload['question']);
        if (!item || state.answers.some(answer => answer.questionId === item.id)) throw new Error('คำถามนี้ถูกตอบแล้วหรือไม่พบคำถาม');
        item.prompt = String(payload['prompt']).trim();
      }
      const questions = state.questions.filter(question =>
        !state.answers.some(answer => answer.questionId === question.id)).reverse();
      if (action === 'pending_questions') return { questions, playerHearts: state.hearts };
      this.save();
      const offset = Number(payload['offset'] ?? 0);
      return { role: this.role, playerHearts: state.hearts, encouragementRepeat: state.encouragementRepeat, encouragements: [...state.encouragements].reverse(), questions,
        answers: state.answers.slice(offset, offset + 100), logins: state.logins.slice(offset, offset + 100) };
    }

    if (action === 'reset_player_hearts' || action === 'pending_questions') throw new Error('ต้องใช้บัญชีเจ้าของ');
    if (action === 'start') {
      this.activeGame = state.hearts ? String(payload['game']) : '';
      this.activeLevel = state.levels[this.activeGame] ?? 1;
    }
    if (action === 'finish' && this.activeGame) {
      const score = Number(payload['score']);
      const rules = levelRules(this.activeLevel);
      const goals: Record<string, number> = { match: rules.pairs * 10,
        tap: rules.tapGoal, sequence: rules.sequenceGoal, math: rules.mathGoal, brick: 180 };
      won = score >= goals[this.activeGame];
      if (won) state.levels[this.activeGame] = Math.min(maxLevel, this.activeLevel + 1);
      if (!won) state.hearts = Math.max(0, state.hearts - 1);
      state.best[this.activeGame] = Math.max(score, state.best[this.activeGame] ?? 0);
      state.unlocked ||= this.activeGame === 'match' && won;
      this.activeGame = '';
    }
    const question = state.hearts < 5
      ? state.questions.find(item => !state.answers.some(answer => answer.questionId === item.id)) ?? null
      : null;
    if (action === 'answer' && question && payload['question'] === question.id) {
      state.answers.unshift({ questionId: question.id, prompt: question.prompt, answer: String(payload['answer']), created_at: now });
      state.hearts++;
    }
    let encouragement = null;
    if (action === 'encouragement') {
      const lastId = state.encouragementSeen.at(-1);
      if (state.encouragementConsecutiveViews === 1) {
        encouragement = state.encouragements.find(item => item.id === lastId) ?? null;
      }
      encouragement ??= state.encouragements.find(item => !state.encouragementSeen.includes(item.id)) ?? null;
      if (!encouragement && state.encouragementRepeat) {
        encouragement = state.encouragementSeen
          .filter(id => id !== lastId)
          .map(id => state.encouragements.find(item => item.id === id))
          .find(item => item !== undefined) ?? null;
      }
      if (encouragement) {
        const id = encouragement.id;
        state.encouragementConsecutiveViews = id === lastId ? 2 : 1;
        state.encouragementSeen = [...state.encouragementSeen.filter(seen => seen !== id), id];
      }
    }
    if (state.hearts === 5) {
      state.heartRefillDueAt = null;
    } else if (state.hearts === 0 && (heartsBefore > 0 || state.heartRefillDueAt === null)) {
      state.heartRefillDueAt = Math.min(state.heartRefillDueAt ?? Infinity, nextThaiMidnight(clock), clock + 6 * hour);
    } else {
      state.heartRefillDueAt ??= nextThaiMidnight(clock);
    }
    this.save();
    return { role: this.role, hearts: state.hearts,
      refillInMs: state.heartRefillDueAt === null ? null : Math.max(0, state.heartRefillDueAt - clock), best: state.best, unlocked: state.unlocked,
      active: Boolean(this.activeGame), level: this.activeLevel, levels: state.levels, won, question, encouragement };
  }

  private save(): void {
    try { localStorage.setItem(this.storageKey, JSON.stringify(this.state)); } catch { /* optional in demo */ }
  }
}
