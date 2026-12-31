import { useState, useCallback, useRef, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { clearSubtitleIntent } from '../utils/subtitleIntent';
import { isMacOS } from '../utils/platform';

export type LayoutMode = 'main' | 'pip' | '2x2' | 'bigbottom' | 'sbs' | '3x2' | '3x3';
/** The windows beside the main one, which is window 1. */
export type SlotId = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

const ALL_SLOTS: SlotId[] = [2, 3, 4, 5, 6, 7, 8, 9];
const WINDOWS: Record<LayoutMode, number> = { main: 1, pip: 2, sbs: 2, '2x2': 4, bigbottom: 4, '3x2': 6, '3x3': 9 };

/** The windows of a layout beside the main one. */
export const slotsOf = (mode: LayoutMode | undefined): SlotId[] => ALL_SLOTS.filter((id) => id <= WINDOWS[mode ?? 'main']);

/** Rows and columns of the layouts whose windows are all the same size. */
export const gridOf = (mode: LayoutMode | undefined): { columns: number; rows: number } | null =>
    mode === '2x2' ? { columns: 2, rows: 2 } : mode === '3x2' ? { columns: 3, rows: 2 } : mode === '3x3' ? { columns: 3, rows: 3 } : null;

/** How many windows this PC plays smoothly at the same time. */
export function maxWindows(pc: { hardwareConcurrency?: number; deviceMemory?: number } = navigator, mac = isMacOS): number {
    const threads = pc.hardwareConcurrency || 8;
    const memory = pc.deviceMemory || 8;
    // Safari's engine never reports more than 8 threads: on a Mac, 8 means 8 or more.
    return threads <= 4 || memory <= 4 ? 4 : threads < 8 || (threads === 8 && !mac) ? 6 : 9;
}
export const layoutFits = (mode: LayoutMode) => WINDOWS[mode] <= maxWindows();
export type MultiviewEngineMode = 'mpv_canvas' | 'hls';

export interface ViewerSlot {
    id: SlotId;
    channelName: string | null;
    channelUrl: string | null;
    sourceName: string | null;
    active: boolean;
}

export interface MainSlot {
    channelName: string | null;
    channelUrl: string | null;
    sourceName: string | null;
}

const EMPTY_SLOTS: ViewerSlot[] = ALL_SLOTS.map((id) => ({ id, channelName: null, channelUrl: null, sourceName: null, active: false }));

/** Scale factor applied to mpv_set_geometry coordinates to account for DPR */
function dpr() {
    return window.devicePixelRatio || 1;
}

/** Compute the target rect (in physical pixels) for the primary MPV slot on the Hero page */
export function primaryRect(mode: LayoutMode, _engineMode?: MultiviewEngineMode): { x: number; y: number; w: number; h: number } {
    const d = dpr();
    const W = Math.round(window.innerWidth * d);
    const H = Math.round(window.innerHeight * d);
    const gap = Math.round(2 * d);

    const grid = gridOf(mode);
    if (grid) {
        return {
            x: 0,
            y: 0,
            w: Math.floor((W - (grid.columns - 1) * gap) / grid.columns),
            h: Math.floor((H - (grid.rows - 1) * gap) / grid.rows),
        };
    }
    switch (mode) {
        case 'bigbottom': {
            const cellW = Math.floor((W - 2 * gap) / 3);
            const cellH = Math.floor(cellW * 9 / 16);
            return { x: 0, y: 0, w: W, h: H - cellH };
        }
        case 'sbs': {
            const maxW = Math.floor((W - gap) / 2);
            const maxH = H;
            let cellW = maxW;
            let cellH = Math.floor(cellW * 9 / 16);
            if (cellH > maxH) {
                cellH = maxH;
                cellW = Math.floor(cellH * 16 / 9);
            }
            const totalW = cellW * 2 + gap;
            const offsetX = Math.floor((W - totalW) / 2);
            const offsetY = Math.floor((H - cellH) / 2);
            return { x: offsetX, y: offsetY, w: cellW, h: cellH };
        }
        default:
            // main / pip — fill window
            return { x: 0, y: 0, w: 0, h: 0 };
    }
}

export function useMultiview() {
    const [layout, setLayout] = useState<LayoutMode>('main');
    const [slots, setSlots] = useState<ViewerSlot[]>(EMPTY_SLOTS.map(s => ({ ...s })));
    const mainSlotRef = useRef<MainSlot>({ channelName: null, channelUrl: null, sourceName: null });
    const layoutRef = useRef<LayoutMode>('main');
    const slotsRef = useRef<ViewerSlot[]>(slots);

    // Engine mode: 'mpv_canvas' uses in-DOM <canvas> via libmpv; 'hls' uses in-DOM <video> via hls.js
    const [engineMode, setEngineModeState] = useState<MultiviewEngineMode>(() => {
        const saved = localStorage.getItem('multiviewEngineMode');
        // HLS is the default engine; only an explicit 'mpv_canvas' choice opts
        // into the canvas engine.
        return saved === 'mpv_canvas' ? 'mpv_canvas' : 'hls';
    });
    const engineModeRef = useRef<MultiviewEngineMode>(engineMode);
    useEffect(() => { engineModeRef.current = engineMode; }, [engineMode]);

    const setEngineMode = useCallback(async (mode: MultiviewEngineMode) => {
        const prev = engineModeRef.current;
        engineModeRef.current = mode;
        setEngineModeState(mode);
        localStorage.setItem('multiviewEngineMode', mode);

        // When switching away from canvas mode, stop canvas streaming slots
        if (prev === 'mpv_canvas' && mode !== 'mpv_canvas') {
            await invoke('multiview_canvas_stop_all').catch(() => { });
        }
    }, []);

    useEffect(() => { layoutRef.current = layout; }, [layout]);
    useEffect(() => { slotsRef.current = slots; }, [slots]);

    /** Resize primary MPV HWND to match the current layout mode on Hero page */
    const syncMpvGeometry = useCallback(async (mode?: LayoutMode) => {
        const m = mode ?? layoutRef.current;
        const placeholder = m !== 'main' ? document.querySelector('.layout-mpv-placeholder') : null;
        
        let r = { x: 0, y: 0, w: 0, h: 0 };
        let hasPlaceholder = false;

        if (placeholder) {
            try {
                const rect = placeholder.getBoundingClientRect();
                const d = dpr();
                r = {
                    x: Math.round(rect.left * d),
                    y: Math.round(rect.top * d),
                    w: Math.round(rect.width * d),
                    h: Math.round(rect.height * d),
                };
                hasPlaceholder = true;
            } catch (e) {
                // Fallback to primaryRect
            }
        }

        if (!hasPlaceholder) {
            // Only use primaryRect math if we are on the hero page and not in a tab view
            const pr = primaryRect(m, engineModeRef.current);
            r = { x: pr.x, y: pr.y, w: pr.w, h: pr.h };
        }

        try {
            const { Bridge } = await import('../services/tauri-bridge');

            if (m !== 'main') {
                try {
                    await Bridge.setProperty('video-zoom', 0);
                    await Bridge.setProperty('video-align-x', 0);
                    await Bridge.setProperty('video-align-y', 0);
                    await Bridge.setProperty('keepaspect', gridOf(m) === null);
                } catch (e) {}
            } else {
                try {
                    // The display mode is the user's choice: App.tsx puts it back.
                    await Bridge.setProperty('video-zoom', 0);
                    await Bridge.setProperty('video-align-x', 0);
                    await Bridge.setProperty('video-align-y', 0);
                } catch (e) {}
            }

            if (r.w > 0 && r.h > 0) {
                await invoke('mpv_set_geometry', { x: r.x, y: r.y, width: r.w, height: r.h, viewWidth: Math.round(window.innerWidth * dpr()) });
            } else {
                await invoke('mpv_set_geometry', { x: 0, y: 0, width: 0, height: 0 });
            }
        } catch (e) {}
    }, []);

    const notifyMainLoaded = useCallback((channelName: string, channelUrl: string, sourceName?: string | null) => {
        mainSlotRef.current = { channelName, channelUrl, sourceName: sourceName || null };
    }, []);

    const switchLayout = useCallback(async (newLayout: LayoutMode) => {
        if (newLayout === 'main') {
            // Streams of the player in the backend; HLS cells stop on unmount
            await invoke('multiview_canvas_stop_all').catch(() => { });
            setSlots(EMPTY_SLOTS.map(s => ({ ...s })));
        } else {
            // Stop and clear the windows the new layout does not have
            const kept: number[] = slotsOf(newLayout);
            for (const { id, active } of slotsRef.current) {
                if (active && !kept.includes(id)) invoke('multiview_canvas_stop', { slotId: id }).catch(() => { });
            }
            setSlots(prev => prev.map(s => (kept.includes(s.id) ? s : { ...s, channelName: null, channelUrl: null, sourceName: null, active: false })));
        }

        setLayout(newLayout);
        await syncMpvGeometry(newLayout);
        // One-shot re-sync after React commits the new layout and any CSS
        // transitions settle — replaces the old continuous 100ms polling in
        // MultiviewLayout. Idempotent, so extra calls are harmless.
        setTimeout(() => { syncMpvGeometry(newLayout); }, 100);
    }, [syncMpvGeometry]);

    /** Load a stream URL into a secondary slot */
    const sendToSlot = useCallback(async (slotId: SlotId, channelName: string, channelUrl: string, sourceName: string | null = null) => {
        setSlots(prev => prev.map(s =>
            s.id === slotId ? { ...s, channelName, channelUrl, sourceName, active: true } : s
        ));
    }, []);

    /** Swap: load a secondary slot's stream into the primary MPV and vice versa */
    const swapWithMain = useCallback(async (slotId: SlotId, currentSlots: ViewerSlot[]) => {
        const slot = currentSlots.find(s => s.id === slotId);
        if (!slot?.channelUrl) return;

        const prevMain = { ...mainSlotRef.current };
        const newMainUrl = slot.channelUrl;
        const newMainName = slot.channelName;
        const newMainSourceName = slot.sourceName;

        // The main player is about to carry a different channel's stream, and
        // this load bypasses usePlayback (which would normally clear it on a
        // channel change). Drop the subtitle the user picked so the post-reload
        // restore cannot apply its track id to the swapped-in channel.
        clearSubtitleIntent();

        // Load the secondary stream on Main MPV
        try {
            await invoke('mpv_load', { url: newMainUrl });
        } catch (e) {}
        mainSlotRef.current = { channelName: newMainName, channelUrl: newMainUrl, sourceName: newMainSourceName };

        // Put the old main stream into the secondary slot
        if (prevMain.channelUrl) {
            setSlots(prev => prev.map(s =>
                s.id === slotId
                    ? { ...s, channelName: prevMain.channelName, channelUrl: prevMain.channelUrl, sourceName: prevMain.sourceName, active: true }
                    : s
            ));
        } else {
            if (engineModeRef.current === 'mpv_canvas') {
                invoke('multiview_canvas_stop', { slotId }).catch(() => { });
            }
            setSlots(prev => prev.map(s =>
                s.id === slotId ? { ...s, channelName: null, channelUrl: null, sourceName: null, active: false } : s
            ));
        }

        // The primary MPV window is a child HWND that's physically resized to its
        // cell via SetWindowPos. When mpv loads the swapped stream it re-fits that
        // child window to the new video's natural size (it doesn't know the window
        // was resized externally), so the video ends up fullscreen-sized and the
        // grid's black backdrop only exposes its top-left corner inside cell 1.
        // Every other load path re-applies geometry afterward (the guide re-syncs
        // via ChannelPanel's own effect on multiviewSlots change; returning to the
        // hero re-syncs via App.tsx), but the swap does not — so re-apply here.
        // Delayed passes outlast mpv's async window re-fit, which happens once the
        // new stream's first frame lands (network-dependent). Idempotent, so extra
        // passes are harmless.
        const reapplyGeometry = () => {
            const d = window.devicePixelRatio || 1;

            // Hero page: the layout placeholder only exists with a real rect while
            // activeView === 'none'. syncMpvGeometry also re-asserts the video
            // properties (keepaspect/video-zoom) for the layout, so prefer it.
            const placeholder = document.querySelector<HTMLElement>('.layout-mpv-placeholder');
            if (placeholder) {
                const r = placeholder.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) {
                    void syncMpvGeometry(layoutRef.current);
                    return;
                }
            }
        };
        reapplyGeometry();
        setTimeout(reapplyGeometry, 300);
        setTimeout(reapplyGeometry, 900);
        setTimeout(reapplyGeometry, 1800);
        setTimeout(reapplyGeometry, 3000);
    }, [syncMpvGeometry]);

    const stopSlot = useCallback(async (slotId: SlotId) => {
        // A stream of the player in the backend; HLS cells stop on unmount
        invoke('multiview_canvas_stop', { slotId }).catch(() => { });
        setSlots(prev => prev.map(s =>
            s.id === slotId ? { ...s, channelName: null, channelUrl: null, sourceName: null, active: false } : s
        ));
    }, []);

    const setSlotProperty = useCallback(async (slotId: SlotId, property: string, value: any) => {
        try {
            await invoke('multiview_canvas_set_property', { slotId, property, value });
        } catch (e) {}
    }, []);

    /** Reload a slot's stream by re-loading the same URL */
    const reloadSlot = useCallback(async (slotId: SlotId) => {
        const slot = slotsRef.current.find(s => s.id === slotId);
        if (!slot?.channelUrl || !slot?.channelName) return;

        // Briefly clear URL then restore to trigger re-initialization
        setSlots(prev => prev.map(s =>
            s.id === slotId ? { ...s, channelUrl: null, active: false } : s
        ));
        setTimeout(() => {
            setSlots(prev => prev.map(s =>
                s.id === slotId ? { ...s, channelUrl: slot.channelUrl, channelName: slot.channelName, sourceName: slot.sourceName, active: true } : s
            ));
        }, 150);
    }, []);

    const visibleSlotIds: number[] = slotsOf(layout);

    return {
        layout,
        slots,
        visibleSlots: slots.filter(s => visibleSlotIds.includes(s.id)),
        engineMode,
        setEngineMode,
        switchLayout,
        sendToSlot,
        swapWithMain,
        stopSlot,
        reloadSlot,
        setSlotProperty,
        notifyMainLoaded,
        syncMpvGeometry,
    };
}
