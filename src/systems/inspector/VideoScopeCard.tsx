import React, { useEffect, useRef, useState } from 'react';
import { CollapsibleSection, subscribeScopeFrame } from '../../shared';
import styles from './InspectorPanel.module.css';
import { ScopeMode, drawScopeCanvas } from './scopeMath';

export function VideoScopeCard(): React.ReactElement {
  const [mode, setMode] = useState<ScopeMode>('parade');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef<ScopeMode>(mode);
  modeRef.current = mode;

  useEffect(() => {
    return subscribeScopeFrame((frame) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      drawScopeCanvas(ctx, canvas.width, canvas.height, frame, modeRef.current);
    });
  }, []);

  return (
    <CollapsibleSection title="Color Scopes" subtitle="Live" defaultOpen={true}>
      <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
        {(
          [
            { id: 'parade', label: 'RGB Parade' },
            { id: 'waveform', label: 'Luma' },
            { id: 'histogram', label: 'Histogram' },
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            className={styles.secondaryBtn}
            style={{
              flex: 1,
              padding: '3px 4px',
              fontSize: 10,
              borderColor: mode === m.id ? 'var(--accent-blue)' : undefined,
              background: mode === m.id ? 'rgba(91, 140, 255, 0.2)' : undefined,
              color: mode === m.id ? '#fff' : undefined,
            }}
            onClick={() => setMode(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <canvas
        ref={canvasRef}
        width={256}
        height={96}
        style={{
          width: '100%',
          height: 96,
          display: 'block',
          borderRadius: 4,
          border: '1px solid #2e323a',
          background: '#14161a',
        }}
      />
    </CollapsibleSection>
  );
}
