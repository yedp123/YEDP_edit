import { ComparisonMode } from '../../shared';
import { COMPOSITOR_VERTEX_SHADER } from './compositorShaders';

const WIPE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_gradedTex;
uniform sampler2D u_ungradedTex;
uniform sampler2D u_refTex;
uniform int u_mode; // 0=off, 1=split-wipe, 2=before-after, 3=side-by-side
uniform float u_wipePos;
uniform int u_hasRef;
uniform int u_flipY;

void main() {
  vec2 uv = u_flipY == 1 ? vec2(v_uv.x, 1.0 - v_uv.y) : v_uv;
  vec4 graded = texture(u_gradedTex, uv);

  if (u_mode == 2) {
    vec4 ungraded = texture(u_ungradedTex, uv);
    outColor = uv.x < u_wipePos ? ungraded : graded;
    return;
  }

  if (u_mode == 1) {
    if (uv.x < u_wipePos && u_hasRef == 1) {
      outColor = texture(u_refTex, vec2(uv.x, 1.0 - uv.y));
    } else {
      outColor = graded;
    }
    return;
  }

  if (u_mode == 3) {
    if (uv.x < 0.5) {
      vec2 leftUv = vec2(uv.x * 2.0, 1.0 - (uv.y - 0.25) * 2.0);
      if (leftUv.y < 0.0 || leftUv.y > 1.0 || u_hasRef == 0) {
        outColor = vec4(0.047, 0.051, 0.063, 1.0);
      } else {
        outColor = texture(u_refTex, leftUv);
      }
    } else {
      vec2 rightUv = vec2((uv.x - 0.5) * 2.0, (uv.y - 0.25) * 2.0);
      if (rightUv.y < 0.0 || rightUv.y > 1.0) {
        outColor = vec4(0.047, 0.051, 0.063, 1.0);
      } else {
        outColor = texture(u_gradedTex, rightUv);
      }
    }
    return;
  }

  outColor = graded;
}
`;

const MODE_ID: Record<ComparisonMode, number> = {
  off: 0,
  'split-wipe': 1,
  'before-after': 2,
  'side-by-side': 3,
};

export class WipeBlitPass {
  private readonly prog: WebGLProgram;
  private readonly refTex: WebGLTexture;
  private readonly ungradedTex: WebGLTexture;
  private readonly ungradedFbo: WebGLFramebuffer;
  private width = 0;
  private height = 0;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    buildProgram: (vs: string, fs: string) => WebGLProgram,
    createTex: () => WebGLTexture
  ) {
    this.prog = buildProgram(COMPOSITOR_VERTEX_SHADER, WIPE_FRAGMENT_SHADER);
    const posLoc = gl.getAttribLocation(this.prog, 'a_pos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    this.refTex = createTex();
    this.ungradedTex = createTex();
    this.ungradedFbo = gl.createFramebuffer()!;
  }

  getUngradedFramebuffer(w: number, h: number): WebGLFramebuffer {
    if (this.width !== w || this.height !== h) {
      this.width = w;
      this.height = h;
      const { gl } = this;
      gl.bindTexture(gl.TEXTURE_2D, this.ungradedTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.ungradedFbo);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        this.ungradedTex,
        0
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    return this.ungradedFbo;
  }

  render(opts: {
    gradedTex: WebGLTexture;
    mode: ComparisonMode;
    wipePos: number;
    refSource: TexImageSource | null;
    width: number;
    height: number;
    flipY?: boolean;
  }): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, opts.width, opts.height);
    gl.useProgram(this.prog);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, opts.gradedTex);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'u_gradedTex'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.ungradedTex);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'u_ungradedTex'), 1);

    let hasRef = 0;
    if (opts.refSource) {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.refTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, opts.refSource);
      hasRef = 1;
    }
    gl.uniform1i(gl.getUniformLocation(this.prog, 'u_refTex'), 2);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'u_mode'), MODE_ID[opts.mode]);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'u_wipePos'), opts.wipePos);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'u_hasRef'), hasRef);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'u_flipY'), opts.flipY ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose(): void {
    this.gl.deleteTexture(this.refTex);
    this.gl.deleteTexture(this.ungradedTex);
    this.gl.deleteFramebuffer(this.ungradedFbo);
    this.gl.deleteProgram(this.prog);
  }
}
