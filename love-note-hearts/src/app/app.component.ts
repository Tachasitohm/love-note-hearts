import { Component, DestroyRef, inject, signal } from '@angular/core';
import { Question, questions } from './questions';
import { letter } from './letter';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

interface RuntimeConfig { supabaseUrl: string; supabaseKey: string; playerEmail: string }
interface RefillQuestion { id: number; prompt: string }
interface Dashboard {
  questions: RefillQuestion[];
  answers: {prompt: string; answer: string; created_at: string}[];
  logins: {role: string; created_at: string}[];
}
interface ArcadeState extends Dashboard {
  role: 'player' | 'owner';
  hearts: number;
  best: Partial<Record<GameId, number>>;
  unlocked: boolean;
  active: boolean;
  won: boolean | null;
  question: RefillQuestion | null;
}

const goal: Record<GameId, string> = {
  match: 'จับคู่ครบ 6 คู่ ภายใน 16 ครั้ง',
  quiz: 'ตอบถูกอย่างน้อย 3 ข้อ',
  tap: 'แตะให้ได้อย่างน้อย 12 คะแนน',
  sequence: 'จำถูกอย่างน้อย 4 รอบ',
  math: 'จบเกมด้วยอย่างน้อย 8 คะแนน',
};

const games = [
  { id: 'match', icon: '♡', name: 'จับคู่การ์ด', detail: 'เปิดหาคู่ให้ครบ ยิ่งพลิกพลาดน้อยยิ่งได้คะแนนสูง' },
  { id: 'quiz', icon: '?', name: 'ทายคำถาม', detail: 'ตอบ 5 ข้อที่สุ่มจากคลังคำถาม' },
  { id: 'tap', icon: '✿', name: 'แตะดอกไม้', detail: 'แตะดอกไม้ที่ย้ายช่องให้ได้มากที่สุดใน 15 วินาที' },
  { id: 'sequence', icon: '✦', name: 'จำลำดับ', detail: 'ดูแสงแล้วแตะตามลำดับ แต่ละรอบจะยาวขึ้น' },
  { id: 'math', icon: '+', name: 'คิดเลขไว', detail: 'ตอบโจทย์บวก ลบ คูณให้ได้มากที่สุดใน 30 วินาที' },
] as const;

type Game = typeof games[number];
type GameId = Game['id'];

function shuffled<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
})
export class AppComponent {
  private client?: SupabaseClient;
  private playerEmail = '';
  private roundId = '';
  private pendingStart?: { game: Game; id: string };
  private pendingAnswer?: { id: string; question: number; answer: string };
  readonly role = signal<'player' | 'owner' | null>(null);
  readonly ready = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly ownerMode = signal(false);
  readonly hearts = signal(5);
  readonly refill = signal<RefillQuestion | null>(null);
  readonly dashboard = signal<Dashboard | null>(null);
  readonly logOffset = signal(0);
  readonly resultSaved = signal(false);
  readonly won = signal(false);
  readonly goal = goal;
  private readonly formatDate = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private deadline = 0;
  private sequence: number[] = [];
  private sequenceIndex = 0;

  readonly games = games;
  readonly letter = letter;
  readonly squares = Array.from({ length: 9 }, (_, index) => index);
  readonly pads = ['●', '▲', '■', '◆'];
  readonly game = signal<Game | null>(null);
  readonly screen = signal<'home' | 'play' | 'result' | 'letter' | 'refill'>('home');
  readonly score = signal(0);
  readonly best = signal<Partial<Record<GameId, number>>>({});
  readonly unlocked = signal(false);
  readonly remaining = signal(0);
  readonly target = signal(0);
  readonly cards = signal<string[]>([]);
  readonly flipped = signal<number[]>([]);
  readonly matched = signal<number[]>([]);
  readonly round = signal<Question[]>([]);
  readonly questionIndex = signal(0);
  readonly selected = signal<number | null>(null);
  readonly problem = signal<Question | null>(null);
  readonly flash = signal(-1);
  readonly showing = signal(false);
  attempts = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clearTimers());
    void this.connect();
  }

  private async connect(): Promise<void> {
    try {
      const response = await fetch(new URL('runtime-config.json', document.baseURI), { cache: 'no-cache' });
      if (!response.ok) throw new Error('ตั้งค่า runtime-config.json ก่อนเปิดใช้งาน');
      const config: RuntimeConfig = await response.json();
      this.client = createClient(config.supabaseUrl, config.supabaseKey);
      this.playerEmail = config.playerEmail;
      this.ready.set(true);
      const { data } = await this.client.auth.getSession();
      if (data.session) await this.loadSession();
    } catch (error) {
      this.error.set(this.message(error));
    }
  }

  private message(error: unknown): string {
    if (error && typeof error === 'object' && 'message' in error) return String(error.message);
    return 'ทำรายการไม่สำเร็จ กรุณาลองใหม่';
  }

  private async run(task: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try { await task(); }
    catch (error) { this.error.set(this.message(error)); }
    finally { this.busy.set(false); }
  }

  private async rpc(action: string, payload: object = {}): Promise<ArcadeState> {
    const { data, error } = await this.client!.rpc('arcade', { action, payload });
    if (error) throw error;
    const state = data as ArcadeState;
    if (state.role === 'player') {
      this.hearts.set(state.hearts);
      this.best.set(state.best);
      this.unlocked.set(state.unlocked);
    } else {
      this.dashboard.set(state);
    }
    return state;
  }

  private async loadSession(): Promise<void> {
    const state = await this.rpc('login');
    this.role.set(state.role);
    this.screen.set('home');
  }

  login(first: string, password: string): void {
    void this.run(async () => {
      const owner = this.ownerMode();
      const pass = owner ? password : first.replace(/[\s/.-]/g, '');
      if (!owner && !/^\d{8}$/.test(pass)) throw new Error('กรอกวันเดือนปีเกิดเป็นตัวเลข 8 หลัก (พ.ศ.)');
      const { error } = await this.client!.auth.signInWithPassword({
        email: owner ? first.trim() : this.playerEmail, password: pass,
      });
      if (error) throw new Error('เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจข้อมูลแล้วลองใหม่');
      await this.loadSession();
    });
  }

  logout(): void {
    void this.run(async () => {
      if (this.screen() === 'play') {
        this.clearTimers();
        if (this.roundId) await this.rpc('finish', { id: this.roundId, score: 0 });
        this.screen.set('home');
      } else if (this.screen() === 'result' && !this.resultSaved() && this.roundId) {
        await this.rpc('finish', { id: this.roundId, score: this.score() });
      }
      const { error } = await this.client!.auth.signOut({ scope: 'local' });
      if (error) throw error;
      this.roundId = '';
      this.pendingStart = undefined;
      this.pendingAnswer = undefined;
      this.refill.set(null);
      this.dashboard.set(null);
      this.logOffset.set(0);
      this.role.set(null);
      this.screen.set('home');
    });
  }

  dateLabel(value: string): string { return this.formatDate.format(Date.parse(value)); }

  addQuestion(prompt: string, input: HTMLTextAreaElement): void {
    void this.run(async () => {
      if (!prompt.trim()) throw new Error('กรอกคำถามก่อนบันทึก');
      await this.rpc('add_question', { prompt, offset: this.logOffset() });
      input.value = '';
    });
  }

  loadLogs(offset: number): void {
    void this.run(async () => {
      await this.rpc('dashboard', { offset });
      this.logOffset.set(offset);
    });
  }

  openRefill(): void {
    void this.run(async () => {
      const state = await this.rpc('question');
      if (state.hearts === 5) throw new Error('หัวใจเต็มแล้ว');
      this.pendingAnswer = undefined;
      this.refill.set(state.question);
      this.screen.set('refill');
    });
  }

  submitRefill(answer: string): void {
    void this.run(async () => {
      const question = this.refill();
      if (!question || !answer.trim()) throw new Error('กรอกคำตอบก่อนส่ง');
      this.pendingAnswer ??= { id: crypto.randomUUID(), question: question.id, answer: answer.trim() };
      await this.rpc('answer', this.pendingAnswer);
      this.pendingAnswer = undefined;
      this.refill.set(null);
      this.screen.set('home');
    });
  }

  start(game: Game): void {
    void this.run(async () => {
      if (this.pendingStart && this.pendingStart.game.id !== game.id) {
        throw new Error('กรุณากดเริ่มเกมเดิมอีกครั้งเพื่อกู้รายการค้าง');
      }
      this.pendingStart ??= { id: crypto.randomUUID(), game };
      const { id } = this.pendingStart;
      const state = await this.rpc('start', { id, game: game.id });
      this.pendingStart = undefined;
      if (!state.active) throw new Error('หัวใจหมดแล้ว ตอบคำถามเพื่อเติมหัวใจก่อนเล่น');
      this.roundId = id;
      this.beginGame(game);
    });
  }

  private beginGame(game: Game): void {
    this.clearTimers();
    this.game.set(game);
    this.screen.set('play');
    this.score.set(0);
    this.selected.set(null);
    if (game.id === 'match') {
      const symbols = ['♥', '★', '☀', '☾', '✿', '◆'];
      this.cards.set(shuffled([...symbols, ...symbols]));
      this.flipped.set([]);
      this.matched.set([]);
      this.attempts = 0;
    } else if (game.id === 'quiz') {
      this.round.set(shuffled(questions.filter(q => q.choices.length >= 2 && Number.isInteger(q.answer)
        && q.answer >= 0 && q.answer < q.choices.length)).slice(0, 5));
      this.questionIndex.set(0);
    } else if (game.id === 'tap') {
      this.target.set(Math.floor(Math.random() * 9));
      this.startClock(15);
    } else if (game.id === 'sequence') {
      this.sequence = [];
      this.nextSequence();
    } else {
      this.newProblem();
      this.startClock(30);
    }
  }

  home(): void {
    if (this.busy()) return;
    if (this.screen() === 'play') {
      this.score.set(0);
      this.finish();
    } else if (this.screen() !== 'result' || this.resultSaved()) {
      this.error.set('');
      this.screen.set('home');
    }
  }

  flip(index: number): void {
    const open = this.flipped();
    if (open.length === 2 || open.includes(index) || this.matched().includes(index)) return;
    const [first] = open;
    this.flipped.set([...open, index]);
    if (first === undefined) return;

    this.attempts++;
    if (this.cards()[first] !== this.cards()[index]) {
      this.after(650, () => {
        this.flipped.set([]);
        if (this.attempts >= 16) this.finish();
      });
      return;
    }

    this.matched.update(items => [...items, first, index]);
    this.flipped.set([]);
    this.score.update(value => value + 10);
    if (this.matched().length === this.cards().length) {
      this.score.update(value => value + Math.max(0, 40 - (this.attempts - 6) * 5));
      this.finish();
    } else if (this.attempts >= 16) {
      this.finish();
    }
  }

  answer(index: number, question: Question): void {
    if (this.selected() !== null) return;
    this.selected.set(index);
    if (index === question.answer) this.score.update(value => value + 10);
  }

  nextQuestion(): void {
    if (this.questionIndex() + 1 >= this.round().length) {
      this.finish();
      return;
    }
    this.questionIndex.update(index => index + 1);
    this.selected.set(null);
  }

  tap(index: number): void {
    if (index !== this.target() || !this.clockActive()) return;
    this.score.update(value => value + 1);
    this.target.set((index + 1 + Math.floor(Math.random() * 8)) % 9);
  }

  playPad(index: number): void {
    if (this.showing()) return;
    if (index !== this.sequence[this.sequenceIndex]) {
      this.finish();
      return;
    }
    this.sequenceIndex++;
    if (this.sequenceIndex === this.sequence.length) {
      this.score.update(value => value + 1);
      this.nextSequence();
    }
  }

  solve(index: number): void {
    const problem = this.problem();
    if (!problem || !this.clockActive()) return;
    this.score.update(value => index === problem.answer ? value + 1 : Math.max(0, value - 1));
    this.newProblem();
  }

  private newProblem(): void {
    const left = 2 + Math.floor(Math.random() * 11);
    const right = 2 + Math.floor(Math.random() * 10);
    const operation = Math.floor(Math.random() * 3);
    const a = operation === 1 ? Math.max(left, right) : left;
    const b = operation === 1 ? Math.min(left, right) : right;
    const result = operation === 0 ? a + b : operation === 1 ? a - b : a * b;
    const offsets = shuffled([-4, -3, -2, -1, 1, 2, 3, 4]).filter(offset => result + offset >= 0);
    const choices = shuffled([result, ...offsets.slice(0, 3).map(offset => result + offset)]);
    this.problem.set({ prompt: a + ' ' + ['+', '−', '×'][operation] + ' ' + b + ' = ?', choices: choices.map(String), answer: choices.indexOf(result) });
  }

  private nextSequence(): void {
    this.sequence.push(Math.floor(Math.random() * this.pads.length));
    this.sequenceIndex = 0;
    this.showing.set(true);
    this.flash.set(-1);
    this.sequence.forEach((pad, index) => {
      this.after(500 + index * 620, () => this.flash.set(pad));
      this.after(890 + index * 620, () => this.flash.set(-1));
    });
    this.after(500 + this.sequence.length * 620, () => this.showing.set(false));
  }

  private startClock(seconds: number): void {
    this.deadline = performance.now() + seconds * 1000;
    const tick = () => {
      if (this.clockActive()) this.after(100, tick);
    };
    tick();
  }

  private clockActive(): boolean {
    if (this.screen() !== 'play') return false;
    const seconds = Math.ceil(Math.max(0, this.deadline - performance.now()) / 1000);
    this.remaining.set(seconds);
    if (seconds > 0) return true;
    this.finish();
    return false;
  }

  private finish(): void {
    this.clearTimers();
    this.resultSaved.set(false);
    this.screen.set('result');
    this.saveResult();
  }

  saveResult(): void {
    void this.run(async () => {
      const state = await this.rpc('finish', { id: this.roundId, score: this.score() });
      this.won.set(state.won === true);
      this.resultSaved.set(true);
    });
  }

  private after(delay: number, action: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      action();
    }, delay);
    this.timers.add(timer);
  }

  private clearTimers(): void {
    this.timers.forEach(timer => clearTimeout(timer));
    this.timers.clear();
  }
}
