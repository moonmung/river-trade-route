// 화풍 바꾸기 단추: 수채화 | 도트. 게임 화면 왼쪽 위 [기록] 단추 옆에 둔다 (설정 창의 '화풍'과 같은 값).
import type { ArtStyle } from './artStyle';

export function ArtToggle({ value, onChange }: { value: ArtStyle; onChange: (style: ArtStyle) => void }) {
  const option = (style: ArtStyle, label: string, title: string) => (
    <button type="button" className={value === style ? 'is-on' : ''} aria-pressed={value === style} title={title} onClick={() => onChange(style)}>
      {label}
    </button>
  );
  return (
    <div className="art-toggle" role="group" aria-label="화풍">
      {option('paint', '수채화', '수채화·만화풍으로 그립니다')}
      {option('pixel', '도트', '도트(픽셀 아트)로 그립니다')}
    </div>
  );
}
