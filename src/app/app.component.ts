import { Component, DestroyRef, computed, inject, signal, ElementRef, viewChild } from '@angular/core';
import { BrickGame } from './brick-game';
import { LocalDemo } from './local-demo';
import { levelRules, maxLevel } from './levels';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

interface RuntimeConfig { supabaseUrl: string; supabaseKey: string; demo?: boolean; demoEmails?: { player: string; owner: string } }
interface RefillQuestion { id: number; prompt: string }
interface Encouragement { id: number; body: string; image_url?: string | null }
interface Dashboard {
  playerHearts?: number | null;
  encouragements?: Encouragement[];
  encouragementRepeat?: boolean;
  questions: RefillQuestion[];
  answers: {prompt: string; answer: string; created_at: string}[];
  logins: {role: string; created_at: string}[];
}
interface ArcadeState extends Dashboard {
  role: 'player' | 'owner';
  hearts: number;
  refillInMs?: number | null;
  best: Partial<Record<GameId, number>>;
  active: boolean;
  won: boolean | null;
  level: number | null;
  levels: Partial<Record<GameId, number>>;
  question: RefillQuestion | null;
  encouragement: Encouragement | null;
}

const games = [
  { id: 'match', icon: '♡', name: 'จับคู่การ์ด' },
  { id: 'tap', icon: '✿', name: 'แตะดอกไม้' },
  { id: 'sequence', icon: '✦', name: 'จำลำดับ' },
  { id: 'math', icon: '+', name: 'คิดเลขไว' },
  { id: 'brick', icon: '◈', name: 'ตีลูกเด้ง' },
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
  imports: [BrickGame],
  templateUrl: './app.component.html',
})
export class AppComponent {
  private client?: SupabaseClient;
  private roundId = '';
  private pendingStart?: { game: Game; id: string };
  private pendingAnswer?: { id: string; question: number; questionPrompt: string; answer: string };
  readonly demoMode = signal(false);
  private demo?: LocalDemo;
  private preview?: LocalDemo;
  private heartTimer?: ReturnType<typeof setTimeout>;
  private heartCountdown?: ReturnType<typeof setInterval>;
  private readonly refillSeconds = signal<number | null>(null);
  readonly refillClock = computed(() => {
    const seconds = this.refillSeconds();
    if (seconds === null) return null;
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(part => String(part).padStart(2, '0')).join(':');
  });
  readonly previewing = signal(false);
  readonly playerHeartsReset = signal(false);
  private demoEmails?: RuntimeConfig['demoEmails'];
  readonly role = signal<'player' | 'owner' | null>(null);
  readonly ready = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly ownerMode = new URLSearchParams(window.location.search).get('owner') === '1';
  readonly hearts = signal(5);
  readonly refill = signal<RefillQuestion | null>(null);
  readonly encouragement = signal<Encouragement | null>(null);
  readonly encouragementSaved = signal(false);
  readonly questionSaved = signal(false);
  readonly editingQuestion = signal<number | null>(null);
  private readonly questionInput = viewChild<ElementRef<HTMLTextAreaElement>>('prompt');
  private refreshingQuestions = false;
  readonly dashboard = signal<Dashboard | null>(null);
  readonly logOffset = signal(0);
  readonly resultSaved = signal(false);
  readonly won = signal(false);
  readonly level = signal(1);
  readonly levels = signal<Partial<Record<GameId, number>>>({});
  readonly maxLevel = maxLevel;
  readonly rules = computed(() => levelRules(this.level()));
  readonly goal = computed(() => {
    const rules = this.rules();
    return {
      match: 'จับคู่ครบ ' + rules.pairs + ' คู่ ภายใน ' + rules.attempts + ' ครั้ง',
      tap: 'แตะดอกไม้ให้ได้ ' + rules.tapGoal + ' คะแนน',
      sequence: 'จำถูก ' + rules.sequenceGoal + ' รอบ',
      math: 'เป้า ' + rules.mathGoal + ' คะแนน',
      brick: '',
    };
  });
  private readonly formatDate = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private deadline = 0;
  private sequence: number[] = [];
  private sequenceIndex = 0;

  readonly games = games;
  readonly squares = Array.from({ length: 9 }, (_, index) => index);
  readonly pads = ['●', '▲', '■', '◆'];
  readonly game = signal<Game | null>(null);
  readonly screen = signal<'home' | 'play' | 'result' | 'refill' | 'encouragement'>('home');
  readonly score = signal(0);
  readonly best = signal<Partial<Record<GameId, number>>>({});
  readonly remaining = signal(0);
  readonly target = signal(0);
  readonly cards = signal<string[]>([]);
  readonly flipped = signal<number[]>([]);
  readonly matched = signal<number[]>([]);
  readonly problem = signal<{ prompt: string; answer: number } | null>(null);
  readonly flash = signal(-1);
  readonly showing = signal(false);
  attempts = 0;

  constructor() {
    const refresh = () => void this.refreshPendingQuestions();
    const questionTimer = setInterval(refresh, 15_000);
    document.addEventListener('visibilitychange', refresh);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(questionTimer);
      document.removeEventListener('visibilitychange', refresh);
      this.clearTimers();
      this.clearRefillTimers();
    });
    void this.connect();
  }

  private async connect(): Promise<void> {
    try {
      const response = await fetch(new URL('runtime-config.json', document.baseURI), { cache: 'no-cache' });
      if (!response.ok) throw new Error('ตั้งค่า runtime-config.json ก่อนเปิดใช้งาน');
      const config: RuntimeConfig = await response.json();
      if (config.demo && ['localhost', '127.0.0.1'].includes(location.hostname)) {
        this.demo = new LocalDemo();
        this.demoEmails = config.demoEmails;
        this.demoMode.set(true);
        this.ready.set(true);
        return;
      }
      this.client = createClient(config.supabaseUrl, config.supabaseKey);
      const { data, error } = await this.client.auth.getSession();
      if (error) throw error;
      if (data.session?.user.is_anonymous && this.ownerMode) {
        await this.client.auth.signOut({ scope: 'local' });
      } else if (data.session) {
        try {
          await this.loadSession();
        } catch (error) {
          await this.client.auth.signOut({ scope: 'local' });
          throw error;
        }
      }
      this.ready.set(true);
    } catch (error) {
      this.error.set(this.message(error));
      this.ready.set(Boolean(this.client));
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

  private async rpc(action: string, payload: Record<string, unknown> = {}): Promise<ArcadeState> {
    const local = this.preview ?? this.demo;
    const { data, error } = local
      ? { data: local.call(action, payload), error: null }
      : await this.client!.rpc('arcade', { action, payload });
    if (error) throw error;
    const state = data as ArcadeState;
    if (state.role === 'player') {
      this.hearts.set(state.hearts);
      this.scheduleRefill(state.refillInMs);
      this.best.set(state.best);
      this.levels.set(state.levels ?? {});
    } else {
      this.dashboard.set(state);
      this.closeAnsweredQuestionEditor(state.questions);
    }
    return state;
  }

  private clearRefillTimers(): void {
    clearTimeout(this.heartTimer);
    clearInterval(this.heartCountdown);
    this.refillSeconds.set(null);
  }

  private scheduleRefill(remaining?: number | null): void {
    this.clearRefillTimers();
    if (remaining == null) return;

    const deadline = Date.now() + remaining;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      this.refillSeconds.set(seconds);
      if (seconds === 0) clearInterval(this.heartCountdown);
    };
    this.heartCountdown = setInterval(tick, 250);
    tick();

    const refresh = async () => {
      if (this.busy()) {
        this.heartTimer = setTimeout(refresh, 500);
        return;
      }
      this.busy.set(true);
      try {
        await this.rpc('state');
      } catch {
        this.heartTimer = setTimeout(refresh, 30_000);
      } finally {
        this.busy.set(false);
      }
    };
    this.heartTimer = setTimeout(refresh, Math.max(500, remaining + 100));
  }

  resetPlayerHearts(): void {
    if (this.role() !== 'owner' || this.previewing()) return;
    void this.run(async () => {
      this.playerHeartsReset.set(false);
      await this.rpc('reset_player_hearts', { offset: this.logOffset() });
      this.playerHeartsReset.set(true);
    });
  }

  openPreview(): void {
    if (this.role() !== 'owner' || this.busy()) return;
    void this.run(async () => {
      this.preview = new LocalDemo('baby-arcade-owner-preview', true);
      this.preview.enter('player');
      await this.rpc('state');
      this.previewing.set(true);
      this.screen.set('home');
    });
  }

  closePreview(): void {
    if (!this.preview || this.busy()) return;
    this.clearTimers();
    this.clearRefillTimers();
    this.preview = undefined;
    this.pendingStart = undefined;
    this.pendingAnswer = undefined;
    this.game.set(null);
    this.refill.set(null);
    this.encouragement.set(null);
    this.screen.set('home');
    this.error.set('');
    this.previewing.set(false);
  }

  private async loadSession(): Promise<void> {
    const state = await this.rpc('login');
    this.role.set(state.role);
    this.screen.set('home');
  }

  enterOwner(password: string): void {
    void this.run(async () => {
      const client = this.client!;
      const { error } = await client.auth.signInWithPassword({
        email: 'tachasit.kw@gmail.com',
        password,
      });
      if (error) throw new Error('เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจสอบรหัสผ่าน');

      try {
        await this.loadSession();
      } catch (error) {
        await client.auth.signOut({ scope: 'local' });
        throw error;
      }
    });
  }

  enterPlayer(email: string): void {
    void this.run(async () => {
      const address = email.trim().toLowerCase();
      if (this.demo) {
        if (address !== this.demoEmails?.player) throw new Error('อีเมลนี้ไม่มีสิทธิ์เข้าเล่น');
        this.demo.enter('player');
      } else {
        const client = this.client!;
        const { data, error } = await client.rpc('arcade_player_email_allowed', { address });
        if (error) throw error;
        if (data !== true) throw new Error('อีเมลนี้ไม่มีสิทธิ์เข้าเล่น');
        const { error: loginError } = await client.auth.signInAnonymously({ options: { data: { arcade_email: address } } });
        if (loginError) throw loginError;
      }
      await this.loadSession();
    });
  }

  enterDemoOwner(email: string): void {
    void this.run(async () => {
      if (!this.demo || email.trim().toLowerCase() !== this.demoEmails?.owner) {
        throw new Error('อีเมลนี้ไม่มีสิทธิ์เข้า Admin');
      }
      this.demo.enter('owner');
      await this.loadSession();
    });
  }

  logout(): void {
    this.closePreview();
    void this.run(async () => {
      this.clearRefillTimers();
      if (this.screen() === 'play') {
        this.clearTimers();
        if (this.roundId) await this.rpc('finish', { id: this.roundId, score: 0 });
        this.screen.set('home');
      } else if (this.screen() === 'result' && !this.resultSaved() && this.roundId) {
        await this.rpc('finish', { id: this.roundId, score: this.score() });
      }
      if (!this.demo) {
        const { error } = await this.client!.auth.signOut({ scope: 'local' });
        if (error) throw error;
      }
      this.roundId = '';
      this.pendingStart = undefined;
      this.pendingAnswer = undefined;
      this.refill.set(null);
      this.encouragement.set(null);
      this.encouragementSaved.set(false);
      this.questionSaved.set(false);
      this.editingQuestion.set(null);
      this.dashboard.set(null);
      this.playerHeartsReset.set(false);
      this.logOffset.set(0);
      this.clearRefillTimers();
      this.role.set(null);
      this.screen.set('home');
    });
  }

  dateLabel(value: string): string { return this.formatDate.format(Date.parse(value)); }

  editQuestion(question: RefillQuestion, input: HTMLTextAreaElement): void {
    this.editingQuestion.set(question.id);
    this.questionSaved.set(false);
    input.value = question.prompt;
    input.focus();
  }

  cancelEdit(input: HTMLTextAreaElement): void {
    this.editingQuestion.set(null);
    this.questionSaved.set(false);
    input.value = '';
  }

  saveQuestion(prompt: string, input: HTMLTextAreaElement): void {
    void this.run(async () => {
      this.questionSaved.set(false);
      if (!prompt.trim()) throw new Error('กรอกคำถามก่อนบันทึก');
      const question = this.editingQuestion();
      await this.rpc(question === null ? 'add_question' : 'edit_question', {
        question, prompt, offset: this.logOffset(),
      });
      this.cancelEdit(input);
      this.questionSaved.set(true);
      input.focus();
    });
  }

  saveEncouragement(input: HTMLTextAreaElement, drawing: HTMLInputElement): void {
    void this.run(async () => {
      this.encouragementSaved.set(false);
      const body = input.value.trim();
      if (!body) throw new Error('กรอกข้อความให้กำลังใจก่อนบันทึก');
      const image = drawing.files?.[0];
      let imageUrl: string | null = null;
      if (image) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.type) || image.size > 512000) {
          throw new Error('เลือกไฟล์ PNG, JPG หรือ WebP ขนาดไม่เกิน 500 KB');
        }
        imageUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('เปิดรูปวาดไม่สำเร็จ กรุณาเลือกใหม่'));
          reader.readAsDataURL(image);
        });
      }
      await this.rpc('add_encouragement', { body, imageUrl, offset: this.logOffset() });
      drawing.value = '';
      input.value = '';
      this.encouragementSaved.set(true);
      input.focus();
    });
  }

  setEncouragementRepeat(repeat: boolean): void {
    void this.run(async () => {
      await this.rpc('set_encouragement_repeat', { repeat, offset: this.logOffset() });
    });
  }

  removeEncouragement(message: Encouragement): void {
    if (!window.confirm('ลบข้อความให้กำลังใจนี้ใช่ไหม?')) return;
    void this.run(async () => {
      await this.rpc('delete_encouragement', { id: message.id, offset: this.logOffset() });
    });
  }

  openEncouragement(): void {
    void this.run(async () => {
      const state = await this.rpc('encouragement');
      this.encouragement.set(state.encouragement ?? null);
      this.screen.set('encouragement');
    });
  }

  async refreshPendingQuestions(): Promise<void> {
    const dashboard = this.dashboard();
    if (!dashboard || this.role() !== 'owner' || this.previewing() || this.busy()
        || this.refreshingQuestions || document.hidden) return;

    this.refreshingQuestions = true;
    try {
      const { data, error } = this.demo
        ? { data: this.demo.call('pending_questions', {}), error: null }
        : await this.client!.rpc('arcade', { action: 'pending_questions' });
      if (error || !Array.isArray(data?.questions) || this.dashboard() !== dashboard
          || this.previewing() || this.busy()) return;
      this.dashboard.set({ ...dashboard, questions: data.questions, playerHearts: data.playerHearts });
      this.closeAnsweredQuestionEditor(data.questions);
    } catch {
      // The next refresh can retry after a connection failure.
    } finally {
      this.refreshingQuestions = false;
    }
  }

  private closeAnsweredQuestionEditor(questions: RefillQuestion[]): void {
    const edited = this.editingQuestion();
    if (edited === null || questions.some(question => question.id === edited)) return;

    const input = this.questionInput()?.nativeElement;
    if (input) this.cancelEdit(input);
    else this.editingQuestion.set(null);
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
      if (state.hearts >= 5) { this.screen.set('home'); return; }
      this.pendingAnswer = undefined;
      this.refill.set(state.question);
      this.screen.set('refill');
    });
  }

  submitRefill(answer: string): void {
    void this.run(async () => {
      const question = this.refill();
      if (!question || !answer.trim()) throw new Error('กรอกคำตอบก่อนส่ง');
      this.pendingAnswer ??= { id: crypto.randomUUID(), question: question.id, questionPrompt: question.prompt, answer: answer.trim() };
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
      if (!state.active) {
        throw new Error(state.hearts === 0
          ? 'หัวใจหมดแล้ว ตอบคำถามหรือรอเติมหัวใจก่อนเล่น'
          : 'เริ่มเกมไม่ได้ กรุณาลองใหม่');
      }
      this.roundId = id;
      this.level.set(state.level ?? 1);
      this.beginGame(game);
    });
  }

  private beginGame(game: Game): void {
    this.clearTimers();
    this.game.set(game);
    this.screen.set('play');
    this.score.set(0);
    if (game.id === 'match') {
      const symbols = ['♥', '★', '☀', '☾', '✿', '◆', '▲', '●'].slice(0, this.rules().pairs);
      this.cards.set(shuffled([...symbols, ...symbols]));
      this.flipped.set([]);
      this.matched.set([]);
      this.attempts = 0;
    } else if (game.id === 'tap') {
      this.target.set(Math.floor(Math.random() * 9));
      this.startClock(this.rules().tapSeconds);
      this.moveFlowerOnTimer();
    } else if (game.id === 'sequence') {
      this.sequence = [];
      this.nextSequence();
    } else if (game.id === 'math') {
      this.newProblem();
      this.startClock(this.rules().mathSeconds);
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
        if (this.attempts >= this.rules().attempts) this.finish();
      });
      return;
    }

    this.matched.update(items => [...items, first, index]);
    this.flipped.set([]);
    this.score.update(value => value + 10);
    if (this.matched().length === this.cards().length) {
      this.score.update(value => value + Math.max(0, 40 - (this.attempts - this.rules().pairs) * 5));
      this.finish();
    } else if (this.attempts >= this.rules().attempts) {
      this.finish();
    }
  }

  tap(index: number): void {
    if (index !== this.target() || !this.clockActive()) return;
    this.score.update(value => value + 1);
    this.moveFlower();
  }

  private moveFlower(): void {
    this.target.update(index => (index + 1 + Math.floor(Math.random() * 8)) % 9);
  }

  private moveFlowerOnTimer(): void {
    this.after(this.rules().tapWindow, () => {
      if (!this.clockActive()) return;
      this.moveFlower();
      this.moveFlowerOnTimer();
    });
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
      if (this.score() >= this.rules().sequenceGoal) this.finish();
      else this.nextSequence();
    }
  }

  solve(value: string): void {
    const problem = this.problem();
    if (!problem || !/^\d+$/.test(value.trim()) || !this.clockActive()) return;
    const correct = Number(value) === problem.answer;
    this.score.update(points => correct ? points + 1 : Math.max(0, points - 1));
    this.newProblem();
  }

  private newProblem(): void {
    const span = 4 + this.level();
    const left = 2 + Math.floor(Math.random() * span);
    const right = 2 + Math.floor(Math.random() * span);
    const operation = Math.floor(Math.random() * (this.level() >= 3 ? 3 : 2));
    const a = operation === 1 ? Math.max(left, right) : left;
    const b = operation === 1 ? Math.min(left, right) : right;
    const result = operation === 0 ? a + b : operation === 1 ? a - b : a * b;
    this.problem.set({ prompt: a + ' ' + ['+', '−', '×'][operation] + ' ' + b + ' = ?', answer: result });
  }

  private nextSequence(): void {
    this.sequence.push(Math.floor(Math.random() * this.pads.length));
    this.sequenceIndex = 0;
    this.showing.set(true);
    this.flash.set(-1);
    const interval = this.rules().flashInterval;
    this.sequence.forEach((pad, index) => {
      const start = 500 + index * interval;
      this.after(start, () => this.flash.set(pad));
      this.after(start + Math.floor(interval * 0.63), () => this.flash.set(-1));
    });
    this.after(500 + this.sequence.length * interval, () => this.showing.set(false));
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

  finish(): void {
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
