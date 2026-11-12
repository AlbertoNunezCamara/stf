from PIL import Image

COLOR_MAP = {
    (0,0,255): '0',
    (79,195,247): '1',
    (244,231,178): '2',
    (168,208,141): '3',
    (106,168,79): '4',
    (56,118,29): '5',
    (139,90,43): '6',
    (109,76,65): '7',
    (93,64,55): '8',
    (62,39,35): '9',
    (189,189,189): 'A',
    (158,158,158): 'B'
}

img = Image.open("maparelieve.png").convert("RGB")
W, H = img.size

assert W == 100 and H == 100, "La imagen debe ser 100x100"

print("RELIEVE_MAPA = [")

for y in range(H):
    row = ""
    for x in range(W):
        pixel = img.getpixel((x, y))
        row += COLOR_MAP.get(pixel, '2')  # fallback a plano

    print(f'"{row}",')

print("]")