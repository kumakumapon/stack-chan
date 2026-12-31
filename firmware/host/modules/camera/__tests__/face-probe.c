#define STACKCHAN_FACE_PROBE
#include "../face-locator.c"
#include <stdio.h>
#include <time.h>

int main(void)
{
    static uint8_t pixels[160 * 120 * 2];
    static uint32_t work[STRIDE * ROWS];
    int endian = getchar();
    if ((endian != 0 && endian != 1) ||
        fread(pixels, 1, sizeof(pixels), stdin) != sizeof(pixels)) return 1;
    int found = 0;
    clock_t start = clock();
    for (int i = 0; i < 10; ++i) found = locate_face(pixels, endian, work);
    printf("%d %.3f\n", found, (clock() - start) * 100.0 / CLOCKS_PER_SEC);
    return 0;
}
