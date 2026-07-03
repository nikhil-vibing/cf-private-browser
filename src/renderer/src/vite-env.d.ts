/// <reference types="vite/client" />

import type { DiaApi } from '../../preload'

declare global {
  interface Window {
    dia: DiaApi
  }
}
