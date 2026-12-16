/// <reference types="vite/client" />
declare module 'mammoth/mammoth.browser.min.js' {
  const mammoth: {
    convertToHtml: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }>;
  };
  export default mammoth;
}
