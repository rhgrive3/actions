// Experimental playable-arena cubemap visibility culler for INKWAVE native stages.
// Renders conservative DoubleSide visibility across realistic gameplay camera probes
// and outputs per-triangle max visible pixel count (uint8_t, 0..255).
//
// Build: g++ -O3 -fopenmp -march=native vis_cull.cpp -o vis_cull
// Usage: ./vis_cull <input.bin> <output_maxpx.bin> <cubemap_res>

#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <cmath>
#include <vector>
#include <algorithm>
#include <cstring>
#include <omp.h>

struct ObjRange {
    uint32_t triStart;
    uint32_t triCount;
    float minX, minY, minZ;
    float maxX, maxY, maxZ;
};

struct Probe {
    float x, y, z;
};

static inline void toFace(int f, float dx, float dy, float dz, float& cx, float& cy, float& cz) {
    switch (f) {
        case 0: cx = -dz; cy =  dy; cz =  dx; break; // +X
        case 1: cx =  dz; cy =  dy; cz = -dx; break; // -X
        case 2: cx =  dx; cy = -dz; cz =  dy; break; // +Y
        case 3: cx =  dx; cy =  dz; cz = -dy; break; // -Y
        case 4: cx =  dx; cy =  dy; cz =  dz; break; // +Z
        default:cx = -dx; cy =  dy; cz = -dz; break; // -Z
    }
}

static inline bool aabbOutsideFace(int f, const ObjRange& o, float px, float py, float pz, float nearP) {
    float xs[2] = {o.minX - px, o.maxX - px};
    float ys[2] = {o.minY - py, o.maxY - py};
    float zs[2] = {o.minZ - pz, o.maxZ - pz};
    int outNear = 0, outL = 0, outR = 0, outB = 0, outT = 0;
    for (int i = 0; i < 2; i++)
    for (int j = 0; j < 2; j++)
    for (int k = 0; k < 2; k++) {
        float cx, cy, cz;
        toFace(f, xs[i], ys[j], zs[k], cx, cy, cz);
        if (cz < nearP) outNear++;
        if (cx < -cz) outL++;
        if (cx >  cz) outR++;
        if (cy < -cz) outB++;
        if (cy >  cz) outT++;
    }
    return (outNear == 8 || outL == 8 || outR == 8 || outB == 8 || outT == 8);
}

struct V3 { float x, y, z; };

static int clipNear(const V3* in, int n, V3* out, float nearP) {
    int m = 0;
    for (int i = 0; i < n; i++) {
        const V3& a = in[i];
        const V3& b = in[(i + 1) % n];
        bool ia = (a.z >= nearP);
        bool ib = (b.z >= nearP);
        if (ia) out[m++] = a;
        if (ia != ib) {
            float t = (nearP - a.z) / (b.z - a.z);
            out[m++] = { a.x + t * (b.x - a.x), a.y + t * (b.y - a.y), nearP };
        }
    }
    return m;
}

static inline float edgeFn(float ax, float ay, float bx, float by, float cx, float cy) {
    return (cx - ax) * (by - ay) - (cy - ay) * (bx - ax);
}

static void rasterDepth(const V3& a, const V3& b, const V3& c, int W, int H, float* zbuf) {
    float invZa = 1.0f / a.z, invZb = 1.0f / b.z, invZc = 1.0f / c.z;
    float sx0 = (a.x * invZa * 0.5f + 0.5f) * W;
    float sy0 = (0.5f - a.y * invZa * 0.5f) * H;
    float sx1 = (b.x * invZb * 0.5f + 0.5f) * W;
    float sy1 = (0.5f - b.y * invZb * 0.5f) * H;
    float sx2 = (c.x * invZc * 0.5f + 0.5f) * W;
    float sy2 = (0.5f - c.y * invZc * 0.5f) * H;

    float area = edgeFn(sx0, sy0, sx1, sy1, sx2, sy2);
    if (std::fabs(area) < 0.25f) return;
    if (area < 0.0f) {
        std::swap(sx1, sx2); std::swap(sy1, sy2); std::swap(invZb, invZc);
        area = -area;
    }

    int minX = std::max(0, (int)std::floor(std::min({sx0, sx1, sx2})));
    int maxX = std::min(W - 1, (int)std::ceil(std::max({sx0, sx1, sx2})));
    int minY = std::max(0, (int)std::floor(std::min({sy0, sy1, sy2})));
    int maxY = std::min(H - 1, (int)std::ceil(std::max({sy0, sy1, sy2})));
    if (minX > maxX || minY > maxY) return;

    float invArea = 1.0f / area;
    for (int y = minY; y <= maxY; y++) {
        float py = y + 0.5f;
        for (int x = minX; x <= maxX; x++) {
            float px = x + 0.5f;
            float w0 = edgeFn(sx1, sy1, sx2, sy2, px, py);
            float w1 = edgeFn(sx2, sy2, sx0, sy0, px, py);
            float w2 = edgeFn(sx0, sy0, sx1, sy1, px, py);
            if (w0 >= 0.0f && w1 >= 0.0f && w2 >= 0.0f) {
                float iz = (w0 * invZa + w1 * invZb + w2 * invZc) * invArea;
                float z = 1.0f / iz;
                // Conservative bias so coplanar decals/overlays remain visible
                float zBiased = z * 1.004f + 0.04f;
                int idx = y * W + x;
                if (zBiased < zbuf[idx]) zbuf[idx] = zBiased;
            }
        }
    }
}

static int countVisiblePx(const V3& a, const V3& b, const V3& c, int W, int H, const float* zbuf) {
    float invZa = 1.0f / a.z, invZb = 1.0f / b.z, invZc = 1.0f / c.z;
    float sx0 = (a.x * invZa * 0.5f + 0.5f) * W;
    float sy0 = (0.5f - a.y * invZa * 0.5f) * H;
    float sx1 = (b.x * invZb * 0.5f + 0.5f) * W;
    float sy1 = (0.5f - b.y * invZb * 0.5f) * H;
    float sx2 = (c.x * invZc * 0.5f + 0.5f) * W;
    float sy2 = (0.5f - c.y * invZc * 0.5f) * H;

    int visPx = 0;
    float area = edgeFn(sx0, sy0, sx1, sy1, sx2, sy2);
    if (std::fabs(area) >= 1e-4f) {
        if (area < 0.0f) {
            std::swap(sx1, sx2); std::swap(sy1, sy2); std::swap(invZb, invZc);
            area = -area;
        }
        int minX = std::max(0, (int)std::floor(std::min({sx0, sx1, sx2})));
        int maxX = std::min(W - 1, (int)std::ceil(std::max({sx0, sx1, sx2})));
        int minY = std::max(0, (int)std::floor(std::min({sy0, sy1, sy2})));
        int maxY = std::min(H - 1, (int)std::ceil(std::max({sy0, sy1, sy2})));
        if (minX <= maxX && minY <= maxY) {
            float invArea = 1.0f / area;
            for (int y = minY; y <= maxY && visPx < 255; y++) {
                float py = y + 0.5f;
                for (int x = minX; x <= maxX && visPx < 255; x++) {
                    float px = x + 0.5f;
                    float w0 = edgeFn(sx1, sy1, sx2, sy2, px, py);
                    float w1 = edgeFn(sx2, sy2, sx0, sy0, px, py);
                    float w2 = edgeFn(sx0, sy0, sx1, sy1, px, py);
                    if (w0 >= 0.0f && w1 >= 0.0f && w2 >= 0.0f) {
                        float iz = (w0 * invZa + w1 * invZb + w2 * invZc) * invArea;
                        float z = 1.0f / iz;
                        if (z <= zbuf[y * W + x]) visPx++;
                    }
                }
            }
        }
    }
    if (visPx == 0) {
        float ptsX[4] = {sx0, sx1, sx2, (sx0 + sx1 + sx2) * (1.0f / 3.0f)};
        float ptsY[4] = {sy0, sy1, sy2, (sy0 + sy1 + sy2) * (1.0f / 3.0f)};
        float ptsZ[4] = {a.z, b.z, c.z, (a.z + b.z + c.z) * (1.0f / 3.0f)};
        for (int k = 0; k < 4; k++) {
            int ix = (int)ptsX[k], iy = (int)ptsY[k];
            if (ix >= 0 && ix < W && iy >= 0 && iy < H && ptsZ[k] <= zbuf[iy * W + ix]) {
                return 1;
            }
        }
    }
    return visPx;
}

int main(int argc, char** argv) {
    if (argc < 4) {
        fprintf(stderr, "Usage: %s <input.bin> <output_maxpx.bin> <res>\n", argv[0]);
        return 1;
    }
    const char* inPath = argv[1];
    const char* outPath = argv[2];
    int RES = atoi(argv[3]);
    if (RES < 64) RES = 256;

    FILE* fp = fopen(inPath, "rb");
    if (!fp) { perror("open input"); return 1; }
    uint32_t numVerts, numTris, numObjs, numProbes;
    if (fread(&numVerts, 4, 1, fp) != 1 ||
        fread(&numTris, 4, 1, fp) != 1 ||
        fread(&numObjs, 4, 1, fp) != 1 ||
        fread(&numProbes, 4, 1, fp) != 1) return 1;

    std::vector<float> pos(numVerts * 3);
    std::vector<uint32_t> idx(numTris * 3);
    std::vector<uint8_t> isOcc(numTris);
    std::vector<ObjRange> objs(numObjs);
    std::vector<Probe> probes(numProbes);

    if (fread(pos.data(), sizeof(float), pos.size(), fp) != pos.size() ||
        fread(idx.data(), sizeof(uint32_t), idx.size(), fp) != idx.size() ||
        fread(isOcc.data(), 1, numTris, fp) != numTris ||
        fread(objs.data(), sizeof(ObjRange), numObjs, fp) != numObjs ||
        fread(probes.data(), sizeof(Probe), numProbes, fp) != numProbes) return 1;
    fclose(fp);

    std::vector<uint8_t> maxPx(numTris, 0);
    const float nearP = 0.15f;

    #pragma omp parallel
    {
        std::vector<float> zbuf(RES * RES);
        std::vector<uint8_t> localMax(numTris, 0);

        #pragma omp for schedule(dynamic, 1)
        for (int pi = 0; pi < (int)numProbes; pi++) {
            float px = probes[pi].x, py = probes[pi].y, pz = probes[pi].z;
            for (int f = 0; f < 6; f++) {
                std::fill(zbuf.begin(), zbuf.end(), 1e30f);

                for (uint32_t oi = 0; oi < numObjs; oi++) {
                    if (aabbOutsideFace(f, objs[oi], px, py, pz, nearP)) continue;
                    uint32_t tEnd = objs[oi].triStart + objs[oi].triCount;
                    for (uint32_t t = objs[oi].triStart; t < tEnd; t++) {
                        if (!isOcc[t]) continue;
                        uint32_t i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
                        V3 v[3];
                        toFace(f, pos[i0*3]-px, pos[i0*3+1]-py, pos[i0*3+2]-pz, v[0].x, v[0].y, v[0].z);
                        toFace(f, pos[i1*3]-px, pos[i1*3+1]-py, pos[i1*3+2]-pz, v[1].x, v[1].y, v[1].z);
                        toFace(f, pos[i2*3]-px, pos[i2*3+1]-py, pos[i2*3+2]-pz, v[2].x, v[2].y, v[2].z);
                        if (v[0].z < nearP && v[1].z < nearP && v[2].z < nearP) continue;
                        if (v[0].x < -v[0].z && v[1].x < -v[1].z && v[2].x < -v[2].z) continue;
                        if (v[0].x >  v[0].z && v[1].x >  v[1].z && v[2].x >  v[2].z) continue;
                        if (v[0].y < -v[0].z && v[1].y < -v[1].z && v[2].y < -v[2].z) continue;
                        if (v[0].y >  v[0].z && v[1].y >  v[1].z && v[2].y >  v[2].z) continue;
                        if (v[0].z >= nearP && v[1].z >= nearP && v[2].z >= nearP) {
                            rasterDepth(v[0], v[1], v[2], RES, RES, zbuf.data());
                        } else {
                            V3 clipped[5];
                            int m = clipNear(v, 3, clipped, nearP);
                            for (int k = 1; k + 1 < m; k++) {
                                rasterDepth(clipped[0], clipped[k], clipped[k+1], RES, RES, zbuf.data());
                            }
                        }
                    }
                }

                for (uint32_t oi = 0; oi < numObjs; oi++) {
                    if (aabbOutsideFace(f, objs[oi], px, py, pz, nearP)) continue;
                    uint32_t tEnd = objs[oi].triStart + objs[oi].triCount;
                    for (uint32_t t = objs[oi].triStart; t < tEnd; t++) {
                        if (localMax[t] >= 16) continue;
                        uint32_t i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
                        V3 v[3];
                        toFace(f, pos[i0*3]-px, pos[i0*3+1]-py, pos[i0*3+2]-pz, v[0].x, v[0].y, v[0].z);
                        toFace(f, pos[i1*3]-px, pos[i1*3+1]-py, pos[i1*3+2]-pz, v[1].x, v[1].y, v[1].z);
                        toFace(f, pos[i2*3]-px, pos[i2*3+1]-py, pos[i2*3+2]-pz, v[2].x, v[2].y, v[2].z);
                        if (v[0].z < nearP && v[1].z < nearP && v[2].z < nearP) continue;
                        if (v[0].x < -v[0].z && v[1].x < -v[1].z && v[2].x < -v[2].z) continue;
                        if (v[0].x >  v[0].z && v[1].x >  v[1].z && v[2].x >  v[2].z) continue;
                        if (v[0].y < -v[0].z && v[1].y < -v[1].z && v[2].y < -v[2].z) continue;
                        if (v[0].y >  v[0].z && v[1].y >  v[1].z && v[2].y >  v[2].z) continue;
                        int pxCount = 0;
                        if (v[0].z >= nearP && v[1].z >= nearP && v[2].z >= nearP) {
                            pxCount = countVisiblePx(v[0], v[1], v[2], RES, RES, zbuf.data());
                        } else {
                            V3 clipped[5];
                            int m = clipNear(v, 3, clipped, nearP);
                            for (int k = 1; k + 1 < m && pxCount < 16; k++) {
                                pxCount += countVisiblePx(clipped[0], clipped[k], clipped[k+1], RES, RES, zbuf.data());
                            }
                        }
                        if (pxCount > 255) pxCount = 255;
                        if ((uint8_t)pxCount > localMax[t]) localMax[t] = (uint8_t)pxCount;
                    }
                }
            }
        }

        #pragma omp critical
        {
            for (uint32_t t = 0; t < numTris; t++) {
                if (localMax[t] > maxPx[t]) maxPx[t] = localMax[t];
            }
        }
    }

    uint32_t vis0 = 0, vis1 = 0;
    for (uint32_t t = 0; t < numTris; t++) {
        if (maxPx[t] == 0) vis0++;
        else if (maxPx[t] <= 1) vis1++;
    }
    printf("vis_cull: 0px=%u (%.1f%%), 1px=%u (%.1f%%) [%u probes @ %dx%d]\n",
           vis0, 100.0 * vis0 / numTris, vis1, 100.0 * vis1 / numTris, numProbes, RES, RES);

    FILE* ofp = fopen(outPath, "wb");
    if (!ofp) { perror("open output"); return 1; }
    fwrite(maxPx.data(), 1, numTris, ofp);
    fclose(ofp);
    return 0;
}
