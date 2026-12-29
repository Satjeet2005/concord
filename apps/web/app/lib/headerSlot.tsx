import { createContext, useContext } from 'react';

/**
 * The left half of the page header, offered to a screen that has its own identity row (Review: back
 * arrow, vendor tile, name, totals). `null` outside the shell, so the screen renders it inline.
 */
export const HeaderSlot = createContext<HTMLElement | null>(null);
export const useHeaderSlot = () => useContext(HeaderSlot);
