// The moment of sealing, in milliseconds. The sheet folds in three, slips into the envelope, the flap closes, the seal drops.
// The signature is made meanwhile; when it takes longer, the closed envelope waits for it and only then the seal comes down.
const CALM = 'cubic-bezier(.2,.8,.2,1)';
const FALL = 'cubic-bezier(.5,0,.9,.4)';
const BOUNCE = 'cubic-bezier(.3,1.5,.5,1)';

export interface Sheet { rect: DOMRect; node: HTMLElement }

const play = (el: Element, frames: Keyframe[], duration: number, delay = 0, easing = CALM) =>
  el.animate(frames, { duration, delay, easing, fill: 'both' });

export function calmly(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Three strips of the same sheet, lying exactly where the sheet lay. */
function strips({ rect, node }: Sheet) {
  const stage = document.createElement('div');
  stage.className = 'fold-stage';
  const third = rect.height / 3;
  const parts = [0, 1, 2].map((n) => {
    const strip = document.createElement('div');
    strip.className = `fold-strip fold-${n}`;
    Object.assign(strip.style, { left: '0', top: `${n * third}px`, width: `${rect.width}px`, height: `${third + 0.5}px` });
    const face = document.createElement('div');
    face.className = 'fold-face';
    const copy = node.cloneNode(true) as HTMLElement;
    Object.assign(copy.style, { position: 'absolute', left: '0', top: `${-n * third}px`, width: `${rect.width}px`, height: `${rect.height}px`, margin: '0', boxShadow: 'none' });
    face.append(copy);
    const back = document.createElement('div');
    back.className = 'fold-behind';
    strip.append(face, back);
    return strip;
  });
  const packet = document.createElement('div');
  packet.className = 'fold-packet';
  Object.assign(packet.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  packet.append(...parts);
  stage.append(packet);
  return { stage, packet, parts, third };
}

export async function fold(sheet: Sheet, envelope: HTMLElement, signed: Promise<unknown>): Promise<void> {
  const part = (name: string) => envelope.querySelector(`.${name}`)!;
  const seal = part('env-seal'), flap = part('env-flap');
  if (calmly()) {
    await signed;
    envelope.classList.remove('waiting');
    await play(envelope, [{ opacity: 0 }, { opacity: 1 }], 200, 0, 'linear').finished;
    return;
  }
  const { stage, packet, parts, third } = strips(sheet);
  document.body.append(stage);
  try {
    const to = envelope.getBoundingClientRect();
    const scale = (to.width - 24) / sheet.rect.width;
    // where the middle strip has to go so that it lies in the envelope
    const x = to.left + to.width / 2 - (sheet.rect.left + sheet.rect.width / 2);
    const y = to.top + to.height / 2 - (sheet.rect.top + sheet.rect.height / 2);
    play(parts[2], [{ transform: 'rotateX(0)' }, { transform: 'rotateX(179deg)' }], 380);
    play(parts[0], [{ transform: 'rotateX(0)' }, { transform: 'rotateX(-179deg)' }], 380, 70);
    play(packet, [
      { transform: 'translate(0,0) scale(1)' },
      { transform: `translate(${x}px,${y - third * scale * 0.95}px) scale(${scale})`, offset: 0.55 },
      { transform: `translate(${x}px,${y}px) scale(${scale})` },
    ], 480, 400);
    play(packet, [{ clipPath: 'inset(-40% -10% 30% -10%)' }, { clipPath: 'inset(-40% -10% 72% -10%)' }], 190, 670, 'linear'); // into the pocket
    play(packet, [{ opacity: 1 }, { opacity: 0 }], 40, 830, 'linear');
    envelope.classList.remove('waiting');
    play(envelope, [{ transform: 'translateY(26px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 300, 380);
    play(seal, [{ opacity: 0 }, { opacity: 0 }], 1, 0);
    play(flap, [{ transform: 'rotateX(178deg)' }, { transform: 'rotateX(0)' }], 300, 860, BOUNCE);
    await Promise.all([new Promise((r) => setTimeout(r, 1130)), signed]);
    stage.remove();
    envelope.classList.add('written'); // it is written: the quiet line under it goes
    seal.getAnimations().forEach((a) => a.cancel());
    await play(seal, [{ transform: 'translate(-50%,-18px) scale(1.2)', opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: 'translate(-50%,0) scale(1)', opacity: 1 }], 170, 0, FALL).finished;
    if (typeof navigator !== 'undefined') navigator.vibrate?.(14);
    play(envelope, [{ transform: 'translateY(0)' }, { transform: 'translateY(2px)', offset: 0.3 }, { transform: 'translateY(0)' }], 220);
    await new Promise((r) => setTimeout(r, 90));
  } finally {
    stage.remove();
  }
}
