// The part of the opening that comes before React: a script at the top of the page decides
// whether to show it, so that nothing of the page flashes up first. It leaves the page's
// own elements alone, which React hasn't taken over yet, and only adds a style sheet.

// What it leaves behind for Opening.tsx to continue with.
export type Early = {
  // For the film. Its graphics context is made before the wordmark is there: nothing can be
  // drawn meanwhile, which would stop it. Whoever takes this has to set it to null.
  canvas: HTMLCanvasElement | null;
  end: () => void;
};
declare global {
  interface Window {
    televoreOpening?: Early;
  }
}

export const SEEN = "televore:opened"; // in this tab
export const LONGEST_WAIT = 9_000; // ms before the page is shown without the opening
const MODIFIERS = /^(Shift|Control|Alt|AltGraph|Meta)$/; // on their own, these don't skip it
export const isJustModifier = (key: string) => MODIFIERS.test(key);

const FILES = ["man.glbz", "chair.glbz", "cabinet.glbz", "plant.glbz", "table.glbz", "floor.webp", "breaking-bad.webp", "queens-gambit.webp", "dark.webp", "chernobyl.webp"];

// What three.js asks for, too: it gets the context that's there already.
export const CONTEXT = { alpha: true, depth: true, stencil: false, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true } as const;

// Only when someone comes to Televore at Home: not when going there from another page,
// back to it, or when loading it again.
export const EARLY_SCRIPT = `(function(){try{
var entry=performance.getEntriesByType("navigation")[0],from=document.referrer;
if(location.pathname!=="/"||document.hidden||!entry||entry.type!=="navigate"||(from&&new URL(from).origin===location.origin)||sessionStorage.getItem("${SEEN}")||matchMedia("(prefers-reduced-motion: reduce)").matches||(navigator.connection&&navigator.connection.saveData))return;
sessionStorage.setItem("${SEEN}","1");
var sheet=new CSSStyleSheet();
sheet.replaceSync(".opening{display:block!important}.app{visibility:hidden}html{overflow:hidden!important;background:#0b0d10!important}");
document.adoptedStyleSheets=document.adoptedStyleSheets.concat(sheet);
var end=function(){clearTimeout(timer);removeEventListener("click",skip,true);removeEventListener("keydown",key,true);
document.adoptedStyleSheets=document.adoptedStyleSheets.filter(function(s){return s!==sheet});var left=early.canvas,gl=left&&left.getContext("webgl2"),off=gl&&gl.getExtension("WEBGL_lose_context");if(off)off.loseContext();early.canvas=null;window.televoreOpening=undefined};
var skip=function(e){e.preventDefault();e.stopPropagation();end()},key=function(e){if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&!${MODIFIERS}.test(e.key))skip(e)};
addEventListener("click",skip,true);addEventListener("keydown",key,true);
var timer=setTimeout(end,${LONGEST_WAIT});
var early=window.televoreOpening={canvas:document.createElement("canvas"),end:end};
${JSON.stringify(FILES)}.forEach(function(name){fetch("/opening/"+name).catch(function(){})});
early.canvas.getContext("webgl2",${JSON.stringify(CONTEXT)});
}catch(e){}})()`;
