import { AfterViewInit, Component, ElementRef, OnDestroy, input, output, signal, viewChild } from '@angular/core';

type Ball = { x: number; y: number; vx: number; vy: number };
type Brick = { x: number; y: number; hits: number; steel: boolean; color: string };
type Bonus = { x: number; y: number; kind: 'split' | 'wide' };

const width = 360;
const height = 460;
const radius = 6;
const paddleY = 426;
const colors = ['#ff82ba', '#ffbc93', '#ffe38f', '#a9e8ba', '#a2d6ff', '#c1a6ff'];

@Component({
  selector: 'app-brick-game',
  template: `
    <div class="brick-hud">
      <span [attr.aria-label]="'เหลือลูก ' + lives() + ' ลูก'">{{ '● '.repeat(lives()) }}{{ '○ '.repeat(3 - lives()) }}</span>
      <button class="brick-control" type="button" (click)="toggle()">{{ running() ? 'พัก' : launched ? 'เล่นต่อ' : 'เริ่ม' }}</button>
    </div>
    <canvas #field class="brick-field" width="360" height="460" tabindex="0"
      aria-label="สนามตีลูกเด้ง ใช้ปุ่มลูกศรซ้ายและขวาหรือลากเพื่อขยับแผ่นรับลูก"
      (pointerdown)="move($event)" (pointermove)="move($event)" (keydown)="key($event)"></canvas>
  `,
  styles: [`
    .brick-hud { display: flex; justify-content: space-between; align-items: center; max-width: 360px; margin: .45rem auto .65rem; color: #ab3676; }
    .brick-control { min-height: 2.75rem; padding: .45rem 1rem; border: 1px solid #e9d3e1; border-radius: .85rem; background: #f9e6f0; color: #752c59; font-weight: 750; }
    .brick-control:hover { background: #f4d7e8; }
    .brick-field { display: block; width: min(100%, 360px); height: auto; margin: auto; touch-action: none; border-radius: 18px; box-shadow: 0 8px 22px #4f21473b; }
  `],
})
export class BrickGame implements AfterViewInit, OnDestroy {
  readonly level = input.required<number>();
  readonly points = output<number>();
  readonly completed = output<void>();
  readonly lives = signal(3);
  readonly running = signal(false);
  launched = false;
  private readonly field = viewChild.required<ElementRef<HTMLCanvasElement>>('field');
  private context!: CanvasRenderingContext2D;
  private frame = 0;
  private previous = 0;
  private paddle = width / 2;
  private wideUntil = 0;
  private elapsed = 0;
  private hits = 0;
  private balls: Ball[] = [];
  private bonuses: Bonus[] = [];
  private bricks: Brick[] = [];

  ngAfterViewInit(): void {
    const context = this.field().nativeElement.getContext('2d');
    if (!context) return;
    this.context = context;
    const layout = Array.from({ length: 24 }, (_, index) => index);
    for (let index = layout.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [layout[index], layout[other]] = [layout[other], layout[index]];
    }
    this.bricks = layout.slice(0, 18 + Math.min(4, this.level() - 1)).map((slot, index) => ({
      x: 15 + (slot % 6) * 56,
      y: 35 + Math.floor(slot / 6) * 28,
      hits: index < 18 ? (this.level() >= 3 && index % Math.max(2, 7 - this.level()) === 0 ? 2 : 1) : 1,
      steel: index >= 18,
      color: colors[slot % colors.length],
    }));
    this.draw();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
  }

  toggle(): void {
    if (!this.context || !this.lives()) return;
    if (this.running()) {
      this.running.set(false);
      cancelAnimationFrame(this.frame);
      return;
    }
    if (!this.balls.length) this.launch();
    this.launched = true;
    this.previous = 0;
    this.running.set(true);
    this.frame = requestAnimationFrame(this.tick);
  }

  move(event: PointerEvent): void {
    if (!this.context) return;
    const canvas = this.field().nativeElement;
    if (event.type === 'pointerdown') canvas.setPointerCapture(event.pointerId);
    const bounds = canvas.getBoundingClientRect();
    this.setPaddle((event.clientX - bounds.left) * width / bounds.width);
  }

  key(event: KeyboardEvent): void {
    if (!this.context || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    this.setPaddle(this.paddle + (event.key === 'ArrowLeft' ? -16 : 16));
  }

  private get halfPaddle(): number {
    return this.elapsed < this.wideUntil ? 53 : 34;
  }

  private setPaddle(position: number): void {
    this.paddle = Math.max(this.halfPaddle, Math.min(width - this.halfPaddle, position));
    if (!this.running()) this.draw();
  }

  private launch(): void {
    this.balls = [{ x: this.paddle, y: paddleY - 12, vx: 90, vy: -190 - this.level() * 14 }];
  }

  private readonly tick = (time: number): void => {
    const seconds = this.previous ? Math.min(0.032, (time - this.previous) / 1000) : 0;
    this.previous = time;
    for (let step = 0; step < 4 && this.running(); step++) this.advance(seconds / 4);
    if (this.running()) {
      this.draw();
      this.frame = requestAnimationFrame(this.tick);
    }
  };

  private advance(dt: number): void {
    this.elapsed += dt;
    this.setPaddle(this.paddle);

    for (const ball of this.balls) {
      const previousY = ball.y;
      const previousX = ball.x;
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      if (ball.x < radius || ball.x > width - radius) {
        ball.x = Math.max(radius, Math.min(width - radius, ball.x));
        ball.vx *= -1;
      }
      if (ball.y < radius) {
        ball.y = radius;
        ball.vy = Math.abs(ball.vy);
      }
      if (ball.vy > 0 && previousY + radius <= paddleY && ball.y + radius >= paddleY
          && Math.abs(ball.x - this.paddle) <= this.halfPaddle + radius) {
        const angle = (ball.x - this.paddle) / (this.halfPaddle + radius) * 1.03;
        const speed = 215 + this.level() * 15;
        ball.vx = Math.sin(angle) * speed;
        ball.vy = -Math.cos(angle) * speed;
        ball.y = paddleY - radius;
      }
      const index = this.bricks.findIndex(brick =>
        ball.x + radius >= brick.x && ball.x - radius <= brick.x + 50 &&
        ball.y + radius >= brick.y && ball.y - radius <= brick.y + 20);
      if (index >= 0) {
        const brick = this.bricks[index];
        if (previousX + radius <= brick.x || previousX - radius >= brick.x + 50) ball.vx *= -1;
        else ball.vy *= -1;
        ball.x = previousX;
        ball.y = previousY;
        if (!brick.steel && --brick.hits === 0) {
          this.bricks.splice(index, 1);
          this.points.emit(++this.hits * 10);
          if (this.level() >= 2 && this.hits % 4 === 0) {
            this.bonuses.push({ x: brick.x + 25, y: brick.y, kind: this.level() >= 4 && this.hits % 8 === 0 ? 'wide' : 'split' });
          }
        }
      }
    }
    if (this.hits === 18) {
      this.end();
      return;
    }
    this.balls = this.balls.filter(ball => ball.y < height + radius);
    if (!this.balls.length) {
      this.lives.update(value => value - 1);
      this.bonuses = [];
      if (!this.lives()) this.end();
      else {
        this.launched = false;
        this.running.set(false);
        this.draw();
      }
      return;
    }
    this.bonuses = this.bonuses.filter(bonus => {
      bonus.y += 95 * dt;
      if (bonus.y >= paddleY - 6 && bonus.y <= paddleY + 12 && Math.abs(bonus.x - this.paddle) <= this.halfPaddle) {
        const ball = this.balls[0];
        if (bonus.kind === 'wide') this.wideUntil = this.elapsed + 12;
        else if (this.balls.length < 5) this.balls.push({ ...ball, vx: ball.vx >= 0 ? -130 : 130 });
        return false;
      }
      return bonus.y < height;
    });
  }

  private end(): void {
    this.running.set(false);
    this.completed.emit();
  }

  private draw(): void {
    const ctx = this.context;
    const background = ctx.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, '#4e2456');
    background.addColorStop(1, '#25182f');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    for (const brick of this.bricks) {
      ctx.fillStyle = brick.steel ? '#8c8da8' : brick.color;
      ctx.beginPath();
      ctx.roundRect(brick.x, brick.y, 50, 20, 5);
      ctx.fill();
      if (brick.steel || brick.hits > 1) {
        ctx.fillStyle = '#4e2456';
        ctx.fillRect(brick.x + 20, brick.y + 9, 10, 2);
      }
    }
    ctx.fillStyle = '#ff84c3';
    ctx.beginPath();
    ctx.roundRect(this.paddle - this.halfPaddle, paddleY, this.halfPaddle * 2, 10, 5);
    ctx.fill();
    for (const ball of this.balls.length ? this.balls : [{ x: this.paddle, y: paddleY - 13 }]) {
      ctx.fillStyle = '#fff4d7';
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = 'bold 18px sans-serif';
    for (const bonus of this.bonuses) {
      ctx.fillStyle = '#ffdc81';
      ctx.fillText(bonus.kind === 'split' ? '✦' : '↔', bonus.x - 8, bonus.y);
    }
  }
}
