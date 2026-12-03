
// iOS-style toggle switch matching the prototype's settings toggles.
export function Toggle({ on, onClick, label, disabled = false }: {
  on: boolean; onClick: () => void; label?: string; disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: 44, height: 26, borderRadius: 13, flex: '0 0 auto', cursor: disabled ? 'default' : 'pointer',
        border: 0, padding: 0, opacity: disabled ? 0.5 : 1,
        background: on ? 'var(--accent)' : 'var(--line2)', transition: 'background .15s', position: 'relative',
      }}
    >
      <span
        style={{
          position: 'absolute', top: 3, left: on ? 21 : 3, width: 20, height: 20, borderRadius: '50%',
          background: on ? 'var(--accentInk)' : 'var(--tx)', transition: 'left .15s',
        }}
      />
    </button>
  )
}
