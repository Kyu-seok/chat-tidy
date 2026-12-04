import { browser } from 'wxt/browser';
import type { ChromeLike } from './chrome-like';

/** The real extension API, seen through the slice ChatTidy uses. */
export const realChrome = browser as unknown as ChromeLike;
