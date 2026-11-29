import { type ImageHighlightLayers } from "./imageHighlights.js";
import { type WordState } from "./constants.js";
import type { Lyric, LyricPart, LyricSyncType } from "./types.js";
export declare let disableRichsync: import("./themeSettings.js").Setting;
export declare const hideCredits: import("./themeSettings.js").Setting;
export declare function findNearestAgent(lyrics: Lyric[], fromIndex: number): string | undefined;
export declare function isNearestLyricRtl(lyrics: Lyric[], fromIndex: number): boolean;
export declare function deriveSyncType(lyrics: Lyric[]): LyricSyncType;
export interface AnimationData {
    /**
     * Time of this part in seconds
     */
    time: number;
    /**
     * Duration of this part in seconds
     */
    duration: number;
    lyricElement: HTMLElement;
    animations: Animation[];
}
export interface PartData extends AnimationData {
    highlightElement: HTMLElement;
    imageLayers?: ImageHighlightLayers;
    letterElements?: HTMLElement[];
    highlightLetterElements?: HTMLElement[];
    wobbleElements: HTMLElement[];
    glowSuppressed?: boolean;
    wordState: WordState;
}
export type LineData = {
    parts: PartData[];
    isScrolled: boolean;
    isAnimationPlayStatePlaying: boolean;
    accumulatedOffsetMs: number;
    isAnimating: boolean;
    lastAnimSetupAt: number;
    isSelected: boolean;
    height: number;
    position: number;
    decorations: Map<HTMLElement, number>;
} & AnimationData;
export declare function newLineData(lyricElement: HTMLElement, startTimeMs: number, durationMs: number): LineData;
export declare function applyDirection(element: HTMLElement, text: string): void;
export declare function createLyricsLine(doc: Document, parts: LyricPart[], line: LineData, lyricElement: HTMLElement, options?: {
    splitBackgroundLine: boolean;
}): HTMLElement;
export declare function buildLineSyncedParts(item: Lyric): LyricPart[];
export declare function addSeekHandler(seek: (timeS: number) => void, lyricElement: HTMLElement, allZero: boolean): void;
export declare function injectRomanization(doc: Document, lyricElement: HTMLElement, lineData: LineData, text: string, timedRomanization?: LyricPart[] | null): void;
export declare function injectTranslation(doc: Document, lyricElement: HTMLElement, text: string, language?: string | null): void;
