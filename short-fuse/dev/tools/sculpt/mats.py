"""Material numbers the sculpts tag their triangles with. The game's model shader gives each its look
(src/32-materials.js, MODEL_MATS): keep the two lists in step."""
STEEL = 0       # blued or parkerised steel: dark, a soft sheen, bright where edges wear
BARE = 1        # bare polished steel: bolts, wear surfaces
POLY = 2        # black polymer, matte, lightly textured
WOOD = 3        # red-brown laminate under lacquer
WALNUT = 4      # darker oiled wood
ALU = 5         # dark anodised aluminium
RUBBER = 6      # rubber and grip panels
BRASS = 7       # cartridge brass
GLASS = 8       # coated lens glass
VOID = 9        # the inside of holes: soaks up light
GREEN = 10      # painted olive (stocks, the charge's case)
LEATHER = 11    # glove leather
SUEDE = 12      # glove palm
CLOTH = 13      # sleeve and uniform cloth (takes the team colour)
CLOTH2 = 14     # second cloth colour
WEB = 15        # webbing, straps, pouches
SKIN = 16
RED = 17        # painted markings
TAN = 18         # painted sand colour
WHITE = 19       # painted white (markings)
NAMES = {v: k for k, v in list(globals().items()) if isinstance(v, int)}
