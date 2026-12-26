/**
 * Import this first in every script that makes network calls. Node's address-family
 * autoselection gives each attempt about 250 ms, which fails on a slow IPv4-only path (ETIMEDOUT or
 * ENETUNREACH while curl works). Two seconds per attempt is enough.
 */
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';

setDefaultAutoSelectFamilyAttemptTimeout(2000);
