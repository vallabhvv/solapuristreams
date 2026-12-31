import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { gridOf, layoutFits, type LayoutMode, type MultiviewEngineMode } from '../../hooks/useMultiview';
import './LayoutPicker.css';

interface LayoutPickerProps {
    currentLayout: LayoutMode;
    onSelect: (layout: LayoutMode) => void;
    engineMode: MultiviewEngineMode;
    onEngineChange: (mode: MultiviewEngineMode) => void;
    isHeroPage?: boolean;
    onOpenChange?: (open: boolean) => void;
}

const LAYOUTS: { mode: LayoutMode; labelKey: string; descKey: string }[] = [
    {
        mode: 'main',
        labelKey: 'layoutMain',
        descKey: 'layoutMainDesc',
    },
    {
        mode: 'pip',
        labelKey: 'layoutPip',
        descKey: 'layoutPipDesc',
    },
    {
        mode: 'sbs',
        labelKey: 'layoutSbs',
        descKey: 'layoutSbsDesc',
    },
    {
        mode: 'bigbottom',
        labelKey: 'layoutBigBottom',
        descKey: 'layoutBigBottomDesc',
    },
    {
        mode: '2x2',
        labelKey: 'layout2x2',
        descKey: 'layout2x2Desc',
    },
    {
        mode: '3x2',
        labelKey: 'layout3x2',
        descKey: 'layout3x2Desc',
    },
    {
        mode: '3x3',
        labelKey: 'layout3x3',
        descKey: 'layout3x3Desc',
    },
];

export function LayoutPicker({ currentLayout, onSelect, engineMode, onEngineChange, isHeroPage, onOpenChange }: LayoutPickerProps) {
    const { t } = useTranslation('player');
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        onOpenChange?.(open);
    }, [open, onOpenChange]);

    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (ref.current && !ref.current.contains(e.target as Node)) {
                setOpen(false);
            }
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    const handleSelect = (mode: LayoutMode) => {
        onSelect(mode);
        setOpen(false);
    };

    return (
        <div className="layout-picker" ref={ref}>
            <button
                className={`layout-picker-btn title-bar-settings-btn ${currentLayout !== 'main' ? 'layout-picker-btn-active' : ''}`}
                onClick={() => setOpen(o => !o)}
                title={t('layoutLabel', { layout: t((LAYOUTS.find(l => l.mode === currentLayout)?.labelKey || 'layoutMain') as never) })}
            >
                <LayoutIcon mode={currentLayout} />
            </button>

            {open && (
                <div className="layout-picker-dropdown">
                    <div className="layout-picker-header">{t('viewLayout')}</div>

                    {/* Viewer Engine toggle */}
                    <div className="lp-engine-row" data-desktop-only="">
                        <span className="lp-engine-label">{t('viewerEngine')}</span>
                        <div className="lp-engine-pills">
                            <button
                                className={`lp-engine-pill ${engineMode === 'mpv_canvas' ? 'lp-engine-pill-active lp-engine-pill-canvas-active' : ''}`}
                                onClick={() => onEngineChange('mpv_canvas')}
                                title={t('mpvInDom')}
                            >
                                MPV
                            </button>
                            <button
                                className={`lp-engine-pill lp-engine-pill-hls ${engineMode === 'hls' ? 'lp-engine-pill-active lp-engine-pill-hls-active' : ''}`}
                                onClick={() => onEngineChange('hls')}
                                title={t('hlsInBrowser')}
                            >
                                HLS
                            </button>
                        </div>
                    </div>

                    <div className="layout-picker-divider" />

                    {LAYOUTS.filter(layout => layoutFits(layout.mode)).map(layout => (
                        <button
                            key={layout.mode}
                            className={`layout-picker-option ${layout.mode === currentLayout ? 'layout-picker-option-active' : ''}`}
                            onClick={() => handleSelect(layout.mode)}
                        >
                            <div className="layout-picker-preview-wrap">
                                <LayoutPreview mode={layout.mode} />
                            </div>
                            <div className="layout-picker-option-text">
                                <span className="layout-picker-option-label">{t(layout.labelKey as never)}</span>
                                <span className="layout-picker-option-desc">{t(layout.descKey as never)}</span>
                            </div>
                            {layout.mode === currentLayout && (
                                <span className="layout-picker-check">✓</span>
                            )}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

// The button icon changes based on current layout
function LayoutIcon({ mode }: { mode: LayoutMode }) {
    if (mode === 'main') {
        // Single square
        return (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="2" y="2" width="12" height="12" rx="1.5" fill="currentColor" opacity="0.85" />
            </svg>
        );
    }
    if (mode === 'pip') {
        // Large square + small pip
        return (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="1" y="1" width="14" height="14" rx="1.5" fill="currentColor" opacity="0.4" />
                <rect x="8.5" y="8.5" width="6" height="5" rx="1" fill="currentColor" opacity="0.9" />
            </svg>
        );
    }
    if (mode === 'sbs') {
        // Side by side
        return (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="1" y="4" width="6.5" height="8" rx="1" fill="currentColor" opacity="0.9" />
                <rect x="8.5" y="4" width="6.5" height="8" rx="1" fill="currentColor" opacity="0.5" />
            </svg>
        );
    }
    const grid = gridOf(mode);
    if (grid) {
        const w = (14 - 2 * (grid.columns - 1)) / grid.columns;
        const h = (14 - 2 * (grid.rows - 1)) / grid.rows;
        return (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                {Array.from({ length: grid.columns * grid.rows }, (_, i) => (
                    <rect key={i} x={1 + (i % grid.columns) * (w + 2)} y={1 + Math.floor(i / grid.columns) * (h + 2)} width={w} height={h} rx="0.75" fill="currentColor" opacity={i === 0 ? 0.9 : 0.5} />
                ))}
            </svg>
        );
    }
    // bigbottom
    return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
            <rect x="1" y="1" width="14" height="9" rx="1" fill="currentColor" opacity="0.9" />
            <rect x="1" y="12" width="4" height="3" rx="0.75" fill="currentColor" opacity="0.5" />
            <rect x="6" y="12" width="4" height="3" rx="0.75" fill="currentColor" opacity="0.5" />
            <rect x="11" y="12" width="4" height="3" rx="0.75" fill="currentColor" opacity="0.5" />
        </svg>
    );
}

// Small grid preview in dropdown
function LayoutPreview({ mode }: { mode: LayoutMode }) {
    const grid = gridOf(mode);
    return (
        <div className="layout-preview">
            {mode === 'main' && (
                <div className="lp-main">
                    <div className="lp-cell lp-cell-main" />
                </div>
            )}
            {mode === 'pip' && (
                <div className="lp-pip">
                    <div className="lp-cell lp-cell-main" />
                    <div className="lp-cell lp-cell-pip" />
                </div>
            )}
            {mode === 'sbs' && (
                <div className="lp-sbs">
                    <div className="lp-cell lp-cell-main" />
                    <div className="lp-cell lp-cell-secondary" />
                </div>
            )}
            {grid && (
                <div className="lp-grid-2x2" style={{ gridTemplateColumns: `repeat(${grid.columns}, 1fr)`, gridTemplateRows: `repeat(${grid.rows}, 1fr)` }}>
                    <div className="lp-cell lp-cell-main" />
                    {Array.from({ length: grid.columns * grid.rows - 1 }, (_, i) => <div key={i} className="lp-cell lp-cell-secondary" />)}
                </div>
            )}
            {mode === 'bigbottom' && (
                <div className="lp-bigbottom">
                    <div className="lp-cell lp-cell-main" />
                    <div className="lp-bottom-row">
                        <div className="lp-cell lp-cell-secondary" />
                        <div className="lp-cell lp-cell-secondary" />
                        <div className="lp-cell lp-cell-secondary" />
                    </div>
                </div>
            )}
        </div>
    );
}
