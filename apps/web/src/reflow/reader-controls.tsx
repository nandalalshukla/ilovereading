import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ActionButton } from '../action-button';
import { leadings, sizes } from './settings';
import type { ReaderSettings } from './settings';

function Choice<Value extends string | number>({ label, value, options, onChange }: {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string; disabled?: boolean }[];
  onChange: (value: Value) => void;
}) {
  const name = useId();
  return (
    <fieldset className="reflow-choice">
      <legend>{label}</legend>
      <div>
        {options.map((option) => (
          <label key={option.value} data-disabled={option.disabled || undefined}>
            <input
              type="radio" name={name} checked={option.value === value} disabled={option.disabled ?? false}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function TextSettings({ settings, onChange, prefersReducedMotion, hasForcedColors, roomForTwo }: {
  settings: ReaderSettings;
  onChange: (settings: ReaderSettings) => void;
  prefersReducedMotion: boolean;
  hasForcedColors: boolean;
  roomForTwo: boolean;
}) {
  const step = sizes.findIndex((size) => size === settings.size);
  const resize = (offset: number) => {
    const size = sizes[step + offset];
    if (size !== undefined) onChange({ ...settings, size });
  };
  return (
    <>
      <div className="reflow-size" role="group" aria-label="Text size">
        <span>Text size</span>
        <ActionButton aria-label="Smaller text" disabled={step <= 0} onClick={() => resize(-1)}>A−</ActionButton>
        <output aria-live="polite">{settings.size}</output>
        <ActionButton aria-label="Larger text" disabled={step >= sizes.length - 1} onClick={() => resize(1)}>A+</ActionButton>
      </div>
      <Choice
        label="Font" value={settings.family}
        options={[{ value: 'serif', label: 'Serif' }, { value: 'sans', label: 'Sans' }]}
        onChange={(family) => onChange({ ...settings, family })}
      />
      <Choice
        label="Line spacing" value={settings.leading} options={leadings.map(({ value, label }) => ({ value: value as number, label }))}
        onChange={(leading) => onChange({ ...settings, leading })}
      />
      <Choice
        label="Paper" value={settings.tone}
        options={[{ value: 'light', label: 'Light' }, { value: 'sepia', label: 'Sepia' }, { value: 'dark', label: 'Dark' }]}
        onChange={(tone) => onChange({ ...settings, tone })}
      />
      {hasForcedColors && <p className="reflow-hint">Your device sets its own high-contrast colours, so the paper does not change.</p>}
      <Choice
        label="Layout" value={settings.layout}
        options={[
          { value: 'auto', label: 'Auto' }, { value: 'one', label: 'One page' },
          { value: 'two', label: 'Two pages', disabled: !roomForTwo }, { value: 'scroll', label: 'Scroll' },
        ]}
        onChange={(layout) => onChange({ ...settings, layout })}
      />
      {!roomForTwo && <p className="reflow-hint">Two pages need a wider window or smaller text.</p>}
      <Choice
        label="Page turn" value={settings.animate && !prefersReducedMotion ? 'on' : 'off'}
        options={[{ value: 'on', label: 'Animated', disabled: prefersReducedMotion }, { value: 'off', label: 'Instant' }]}
        onChange={(value) => onChange({ ...settings, animate: value === 'on' })}
      />
      {prefersReducedMotion && <p className="reflow-hint">Your device asks for reduced motion, so pages change instantly.</p>}
    </>
  );
}

export function Panel({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    if (!end.current) return;
    // The reader can be higher than a very short window.
    panel.current?.scrollIntoView({ block: 'nearest' });
    const observer = new IntersectionObserver(([entry]) => setHasMore(entry?.isIntersecting === false), { root: panel.current });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, []);

  return (
    <section ref={panel} className="reflow-panel" aria-labelledby={id}>
      <header>
        <h4 id={id}>{title}</h4>
        <button type="button" className="reflow-link" onClick={onClose}>Close</button>
      </header>
      {children}
      <span ref={end} className="reflow-panel-end" />
      {hasMore && <span className="reflow-panel-more" aria-hidden="true">More below ↓</span>}
    </section>
  );
}
