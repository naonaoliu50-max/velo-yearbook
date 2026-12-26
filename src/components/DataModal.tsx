import { useEffect, useState } from 'react';
import { ORIGIN_META, PROVIDERS, PROVIDER_IDS, type ProviderId, type SourceInfo } from '../lib/providers';
import { fmtInt, fmtNum } from '../lib/util';

interface Props {
  open: boolean;
  onClose: () => void;
  sources: SourceInfo[];
  totalRides: number;
  onRemoveSource: (key: string) => void;
  onAddProvider: (p: ProviderId) => void;
  onAddFiles: () => void;
}

export default function DataModal({ open, onClose, sources, totalRides, onRemoveSource, onAddProvider, onAddFiles }: Props) {
  const [view, setView] = useState<'list' | 'add'>('list');
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setView('list');
      setConfirmKey(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const accountUrl = typeof window !== 'undefined' ? window.location.protocol !== 'file:' : false;

  return (
    <div
      className="ol-mask"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ol-card dm-card" role="dialog" aria-modal="true" aria-label="数据管理">
        <div className="ol-head">
          <div>
            <span className="ol-eyebrow">DATA SOURCES · 数据管理</span>
            <h3>{view === 'list' ? '已导入的数据' : '增加数据'}</h3>
          </div>
          <button className="ol-x" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </div>

        {view === 'list' ? (
          <div className="ol-body">
            {sources.length === 0 ? (
              <div className="ol-empty">还没有导入任何数据，点下面的「增加数据」开始。</div>
            ) : (
              <>
                <div className="dm-summary">
                  共 {sources.length} 个来源 · {fmtInt(totalRides)} 条骑行
                </div>
                <div className="dm-list">
                  {sources.map((s) => {
                    const meta = ORIGIN_META[s.origin];
                    const sampleOnly = s.origin === 'sample';
                    return (
                      <div className="dm-src" key={s.key}>
                        <i className="dm-dot" style={{ background: meta.color }} />
                        <div className="dm-src-main">
                          <b>{s.label}</b>
                          <span>
                            {s.count} 条骑行 · {fmtNum(s.km, 1)} km
                            {sampleOnly ? ' · 仅供预览，导入新数据后会被替换' : ''}
                          </span>
                        </div>
                        {!sampleOnly &&
                          (confirmKey === s.key ? (
                            <div className="dm-confirm">
                              <button className="btn ghost sm" onClick={() => setConfirmKey(null)}>
                                取消
                              </button>
                              <button
                                className="btn danger sm"
                                onClick={() => {
                                  onRemoveSource(s.key);
                                  setConfirmKey(null);
                                }}
                              >
                                确认移除
                              </button>
                            </div>
                          ) : (
                            <button className="dm-remove" onClick={() => setConfirmKey(s.key)}>
                              移除
                            </button>
                          ))}
                      </div>
                    );
                  })}
                </div>
                <div className="ol-note">
                  <p>
                    移除某个来源会删掉这一批的全部骑行（例如「顽鹿运动 · 2026 年」），其他来源不受影响；也可以到「每一次出发」列表里单独移除某一条骑行。
                  </p>
                </div>
              </>
            )}
            <div className="ol-actions">
              <button className="btn ghost lg" onClick={onClose}>
                关闭
              </button>
              <button className="btn primary lg" onClick={() => setView('add')}>
                ＋ 增加数据
              </button>
            </div>
          </div>
        ) : (
          <div className="ol-body">
            {!accountUrl && (
              <div className="ol-alert">
                当前是双击打开的本地页面，账号同步不可用（本地文件导入仍可正常使用）。要同步顽鹿 / 黑鸟，请双击 <code>启动数据同步.bat</code> 用
                浏览器打开本页面。
              </div>
            )}
            <div className="ol-label">选择要添加的数据来源</div>
            <div className="dm-add-grid">
              {PROVIDER_IDS.map((pid) => {
                const p = PROVIDERS[pid];
                const meta = ORIGIN_META[pid];
                return (
                  <button
                    key={pid}
                    className="dm-add"
                    disabled={!accountUrl}
                    title={accountUrl ? '' : '需要先启动本机同步助手'}
                    onClick={() => onAddProvider(pid)}
                  >
                    <i style={{ background: meta.color }} />
                    <div>
                      <b>{p.appName}</b>
                      <span>登录账号，按年份一次导入平台里的全部骑行</span>
                    </div>
                    <em>→</em>
                  </button>
                );
              })}
              <button className="dm-add" onClick={onAddFiles}>
                <i style={{ background: ORIGIN_META.file.color }} />
                <div>
                  <b>本地 FIT / GPX 文件</b>
                  <span>可一次选多个，支持 Garmin、iGPSPORT、行者、顽鹿、黑鸟等导出的文件</span>
                </div>
                <em>→</em>
              </button>
            </div>
            <div className="ol-note">
              <p>
                账号密码只发给本机小助手代登录官方接口，不保存；导入的数据按来源分组管理，可以随时增删，也可以多种来源混合成一份年报。
              </p>
            </div>
            <div className="ol-actions">
              <button className="btn ghost lg" onClick={() => setView('list')}>
                ← 返回
              </button>
              <button className="btn ghost lg" onClick={onClose}>
                关闭
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
