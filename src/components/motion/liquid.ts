// Draws the blocks of a page as one liquid: where they come close they melt together,
// and their colors mix. One small shader does all of it, so nothing on the page
// itself has to move meanwhile. (From the prototype: melt.js. Only `alpha` is new: there,
// the page faded the canvas. Here it fades itself, so that it doesn't need the page.)

export const MAX = 30; // blocks drawn at once

export type RGB = [number, number, number];
export type Block = {
  id?: string; // of its show: that block becomes this show's block on the next page
  flip: boolean; // the curve runs along the top and bottom instead of the sides
  x: number; y: number; // the middle
  w: number; h: number; // half the width and height
  wl: number; wr: number; // how far the curve cuts into the left and right side
  k: number[]; // the corners, from the top left on
  c: RGB;
};

const REACH = 92; // pixels: its shadow ends 90 from a block, see the shader
const VERTEX = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
const FRAGMENT = `precision highp float;const int M=${MAX};uniform vec4 box[M],corner[M],col[M];uniform vec2 size;uniform int n;uniform float soft,mixing,gloss,alpha;
  float sd(vec4 b,vec4 cr,float wv,vec2 p){if(wv<0.){wv=-wv;p=p.yx;b=b.yxwz;cr=cr.xwzy;}float t=clamp((p.y-b.y+b.w)/(2.*b.w),0.,1.),w=.5+.5*sin(5.6*t+.35);vec2 wave=vec2(floor(wv/1000.),mod(wv,1000.))*w;
    float l=b.x-b.z+wave.x,r=b.x+b.z+wave.y;p-=vec2((l+r)*.5,b.y);vec2 h=vec2((r-l)*.5,b.w);vec2 s=p.x>0.?cr.yz:cr.xw;float k=p.y>0.?s.y:s.x;vec2 q=abs(p)-h+k;return min(max(q.x,q.y),0.)+length(max(q,0.))-k;}
  void main(){vec2 p=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y);float m=1e5;for(int i=0;i<M;i++){if(i>=n)break;m=min(m,sd(box[i],corner[i],col[i].a,p));}
    if(m>90.){gl_FragColor=vec4(0.);return;}
    float s=0.,w=0.;vec3 c=vec3(0.);for(int i=0;i<M;i++){if(i>=n)break;float d=sd(box[i],corner[i],col[i].a,p)-m;s+=exp(-d/soft);float k=exp(-d/mixing);w+=k;c+=k*col[i].rgb*col[i].rgb;}
    float d=m-soft*log(s);c=sqrt(c/w);float in_=clamp(.5-d,0.,1.);float rim=smoothstep(-7.,0.,d)*gloss;c+=(1.-c)*rim*.3+gloss*.05;
    float sh=(1.-in_)*gloss*.2*exp(-max(d,0.)/20.);gl_FragColor=vec4(c*in_+vec3(.11,.06,.13)*sh,in_+sh)*alpha;}`;

export type View = { width: number; height: number }; // of the window, in CSS pixels
export type Liquid = {
  paint: (blocks: Block[], soft: number, mixing: number, gloss: number, alpha: number) => void;
  fit: (view: View) => void;
  clear: () => void;
  isLost: () => boolean;
};

// Null where there's no graphics card to do it, or it takes the processor: then the
// pages just change.
export async function createLiquid(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<Liquid | null> {
  const gl = (canvas as OffscreenCanvas).getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
  if (!gl || gl.isContextLost()) return null;
  // Going on with a shader before it's compiled would stop everything on the screen until
  // then.
  const beside = gl.getExtension("KHR_parallel_shader_compile");
  const until = async (isDone: () => boolean) => {
    while (beside && !gl.isContextLost() && !isDone()) await new Promise((resolve) => setTimeout(resolve, 10));
  };
  const program = gl.createProgram();
  const shaders: WebGLShader[] = [];
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    shaders.push(shader);
  }
  await until(() => shaders.every((shader) => gl.getShaderParameter(shader, beside!.COMPLETION_STATUS_KHR)));
  for (const shader of shaders) {
    gl.attachShader(program, shader);
    gl.deleteShader(shader); // it goes with the program
  }
  gl.bindAttribLocation(program, 0, "a");
  gl.linkProgram(program);
  await until(() => gl.getProgramParameter(program, beside!.COMPLETION_STATUS_KHR));
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const to = { box: at("box"), corner: at("corner"), col: at("col"), size: at("size"), n: at("n"), soft: at("soft"), mixing: at("mixing"), gloss: at("gloss"), alpha: at("alpha") };
  const box = new Float32Array(MAX * 4);
  const corner = new Float32Array(MAX * 4);
  const col = new Float32Array(MAX * 4);
  let scale = 1;

  return {
    fit(view) {
      scale = Math.min(1, 1700 / view.width);
      const [width, height] = [Math.round(view.width * scale), Math.round(view.height * scale)];
      if (canvas.width === width && canvas.height === height) return;
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    },
    paint(blocks, soft, mixing, gloss, alpha) {
      // Nothing of it reaches further than this, so the rest needn't be worked out.
      const [left, top, right, bottom] = [[-1, 0], [0, -1], [1, 0], [0, 1]].map(([x, y]) =>
        Math.max(...blocks.map((b) => (x * b.x + y * b.y + (x ? b.w : b.h) + Math.max(b.wl, b.wr)) * scale)) + REACH);
      const [x, y] = [Math.max(0, Math.floor(-left)), Math.max(0, Math.floor(canvas.height - bottom))];
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(x, y, Math.max(0, Math.ceil(right) - x), Math.max(0, Math.ceil(canvas.height + top) - y));
      blocks.forEach((b, i) => {
        const most = Math.min(b.w, b.h);
        box.set([b.x * scale, b.y * scale, b.w * scale, b.h * scale], i * 4);
        corner.set(b.k.map((radius) => Math.min(radius, most) * scale), i * 4);
        col.set([...b.c, (b.flip ? -1 : 1) * (Math.round(b.wl * scale) * 1000 + Math.round(b.wr * scale))], i * 4);
      });
      gl.uniform4fv(to.box, box);
      gl.uniform4fv(to.corner, corner);
      gl.uniform4fv(to.col, col);
      gl.uniform2f(to.size, canvas.width, canvas.height);
      gl.uniform1i(to.n, blocks.length);
      gl.uniform1f(to.soft, soft * scale);
      gl.uniform1f(to.mixing, mixing * scale);
      gl.uniform1f(to.gloss, gloss);
      gl.uniform1f(to.alpha, alpha);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    clear() {
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    isLost: () => gl.isContextLost(),
  };
}
