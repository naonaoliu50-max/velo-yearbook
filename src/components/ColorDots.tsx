/** 轨迹主色备选（与年度同发调色板一致，方便统一视觉） */
export const TRACK_COLORS = ['#D6FF3F', '#49D6FF', '#FF7A45', '#FF5CB8', '#FFD23F', '#7CFFB2', '#B79BFF', '#FFFFFF'];

const HEX6 = /^#[0-9a-fA-F]{6}$/;

/** 一排色点 + 自定义取色器；受控组件，value 为 #RRGGBB */
export default function ColorDots({
  value,
  onChange,
  label = '轨迹颜色',
}: {
  value: string;
  onChange: (color: string) => void;
  label?: string;
}) {
  const current = value.toLowerCase();
  return (
    <div className="color-dots" role="group" aria-label={label}>
      {TRACK_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          className={`lc-dot ${current === c.toLowerCase() ? 'on' : ''}`}
          style={{ background: c }}
          title={c}
          aria-label={`使用颜色 ${c}`}
          aria-pressed={current === c.toLowerCase()}
          onClick={() => onChange(c)}
        />
      ))}
      <label className="lc-custom" title="自定义颜色">
        <input
          type="color"
          value={HEX6.test(value) ? value : '#d6ff3f'}
          aria-label="自定义轨迹颜色"
          onChange={(e) => onChange(e.target.value.toUpperCase())}
        />
      </label>
    </div>
  );
}
