/* One QQVGA RGB565 frame in, one approximate face centre out.
 * Both the simulator and CoreS3 use this same allocation-free scan. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "frontal-lbp.h"

#define STRIDE 97
#define ROWS 73

static inline int sum(const uint32_t *p, int w, int h)
{
    return (int)p[0] + (int)p[w + h] - (int)p[w] - (int)p[h];
}

static int frontal(const uint32_t *window)
{
    const Stump *f = stumps;
    for (unsigned s = 0; s < sizeof(stages) / sizeof(stages[0]); ++s) {
        int score = 0;
        for (int j = 0; j < stages[s].count; ++j, ++f) {
            const uint32_t *p = window + STRIDE * f->y + f->x;
            const int w = f->w, h = STRIDE * f->h;
            const int center = sum(p + h + w, w, h);
            // Clockwise MB-LBP, with the top left comparison as bit 7.
            unsigned code = (sum(p, w, h) >= center) << 7 |
                (sum(p + w, w, h) >= center) << 6 |
                (sum(p + 2*w, w, h) >= center) << 5 |
                (sum(p + 2*w + h, w, h) >= center) << 4 |
                (sum(p + 2*w + 2*h, w, h) >= center) << 3 |
                (sum(p + w + 2*h, w, h) >= center) << 2 |
                (sum(p + 2*h, w, h) >= center) << 1 |
                (sum(p + h, w, h) >= center);
            score += (f->mask[code >> 5] & (1u << (code & 31))) ? f->left : f->right;
        }
        if (score < stages[s].threshold) return 0;
    }
    return 1;
}

static int locate_face(const uint8_t *pixels, int bigEndian, uint32_t *integral)
{
    static const int widths[] = {96, 84, 72, 64, 56, 48, 42, 36, 32};
    // Cluster nearby votes. Bound both stack use and work on textured backgrounds.
    struct { int x, y, count; } groups[12] = {{0}};
    int best = 0;
    memset(integral, 0, STRIDE * sizeof(uint32_t));
    for (unsigned i = 0; i < sizeof(widths) / sizeof(widths[0]); ++i) {
        const int width = widths[i], height = width * 3 / 4;
        for (int y = 0; y < height; ++y) {
            uint32_t *row = integral + STRIDE * (y + 1);
            const uint8_t *src = pixels + 320 * ((2*y + 1) * 60 / height);
            int value = 0;
            row[0] = 0;
            for (int x = 0; x < width; ++x) {
                const uint8_t *p = src + 2 * ((2*x + 1) * 80 / width);
                const unsigned rgb = p[bigEndian] | (p[1 - bigEndian] << 8);
                value += 6 * (rgb >> 11) + 6 * ((rgb >> 5) & 63) + 2 * (rgb & 31);
                row[x + 1] = row[x + 1 - STRIDE] + value;
            }
        }
        for (int y = 0; y <= height - 24; ++y) {
            for (int x = 0; x <= width - 24; ++x) {
                if (!frontal(integral + y * STRIDE + x)) continue;
                const int cx = (x + 12) * 160 / width, cy = (y + 12) * 120 / height;
                for (unsigned g = 0; g < sizeof(groups) / sizeof(groups[0]); ++g) {
                    int n = groups[g].count;
                    if (n && (abs(groups[g].x / n - cx) > 10 || abs(groups[g].y / n - cy) > 10)) continue;
                    groups[g].x += cx;
                    groups[g].y += cy;
                    if (++groups[g].count > groups[best].count) best = g;
                    break;
                }
            }
        }
    }
    // No image or integral data needs to survive the scan.
    memset(integral, 0, STRIDE * ROWS * sizeof(uint32_t));
    int n = groups[best].count;
    if (n < 3) return 0;
    return 1 + (groups[best].y / n) * 160 + groups[best].x / n;
}

#ifndef STACKCHAN_FACE_PROBE
#include "xs.h"
#include "xsmc.h"

void xs_stackchan_locate_face(xsMachine *the)
{
    xsUnsignedValue length, size;
    const uint8_t *pixels;
    uint32_t *integral;
    int bigEndian = xsmcToBoolean(xsArg(2)) ? 1 : 0;
    xsmcGetBufferReadable(xsArg(0), (void **)&pixels, &length);
    xsmcGetBufferWritable(xsArg(1), (void **)&integral, &size);
    if (length != 160 * 120 * 2 || size != STRIDE * ROWS * sizeof(uint32_t) ||
        ((uintptr_t)integral & 3))
        xsUnknownError("Invalid face locator buffers");
    xsmcSetInteger(xsResult, locate_face(pixels, bigEndian, integral));
}
#endif
