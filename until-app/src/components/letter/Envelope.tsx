import { forwardRef } from 'react';
import { Wax } from './Wax.tsx';

/** The closed letter. `Sealing` moves its parts; by itself it stands there finished. */
export const Envelope = forwardRef<HTMLDivElement, { still?: boolean }>(function Envelope({ still = true }, ref) {
  return (
    <div ref={ref} className={`envelope${still ? '' : ' waiting'}`} aria-hidden="true">
      <i className="env-back" />
      <i className="env-front" />
      <i className="env-crease" />
      <i className="env-flap" />
      <Wax size={104} className="env-seal" />
    </div>
  );
});
