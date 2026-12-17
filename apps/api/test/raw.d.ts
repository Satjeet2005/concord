declare module '*?raw' {
  const content: string;
  export default content;
}

// Vite's glob import, used to load every migration file. Not in the Workers types.
interface ImportMeta {
  glob(
    pattern: string,
    options: { query: '?raw'; import: 'default'; eager: true },
  ): Record<string, string>;
}
