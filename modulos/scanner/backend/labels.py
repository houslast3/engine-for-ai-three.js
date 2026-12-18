"""Indoor semantic metadata, multi-dataset label alignment (Objects365 / COCO / ADE20K),
material priors, and conflict groups for weighted ensemble fusion.
"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class ObjectPrior:
    label_pt: str
    category: str  # furniture | electronics | lighting | decor | storage | textile | architecture | appliance | small | other
    placement: str  # floor | surface | wall | ceiling | any
    preferred_primitive: str  # box | roundedBox | cylinder | sphere | cone | capsule | plane | torus | cushion
    typical_depth_range: tuple[float, float] = (0.20, 0.80)
    typical_height_range: tuple[float, float] = (0.10, 2.20)
    wall_backed: bool = False
    symmetric_xz: bool = False
    compound_template: str | None = None
    keep_min_conf: float = 0.34
    default_material: str = "wood_walnut"
    allowed_materials: tuple[str, ...] = ()


_WOOD_FURN = ("wood_oak", "wood_walnut", "wood_dark", "plastic_matte", "metal_dark", "metal_brushed")
_SOFT_SEAT = ("fabric_velvet", "fabric_linen", "fabric_boucle", "leather")
_TABLE_MAT = ("wood_oak", "wood_walnut", "wood_dark", "marble", "glass", "plastic_matte", "metal_dark")
_STORAGE_MAT = ("wood_oak", "wood_walnut", "wood_dark", "plastic_matte", "plaster_matte", "metal_dark", "rattan")
_TEXTILE_MAT = ("fabric_linen", "fabric_velvet", "fabric_boucle", "rattan")
_RUG_MAT = ("rug_woven", "rug_plush", "fabric_boucle", "fabric_linen")
_POT_MAT = ("terracotta", "ceramic", "concrete", "plastic_matte", "rattan", "wood_oak")

OBJECT_PRIORS: dict[str, ObjectPrior] = {
    "Bed": ObjectPrior("Cama", "furniture", "floor", "roundedBox", (1.85, 2.15), (0.50, 1.35), True, False, "bed", 0.30, "fabric_linen", ("fabric_linen", "fabric_velvet", "fabric_boucle", "wood_walnut", "wood_oak")),
    "Couch": ObjectPrior("Sofá", "furniture", "floor", "roundedBox", (0.82, 1.05), (0.68, 1.05), True, False, "couch", 0.30, "fabric_velvet", _SOFT_SEAT),
    "Armchair": ObjectPrior("Poltrona", "furniture", "floor", "roundedBox", (0.68, 0.92), (0.68, 1.05), False, False, "armchair", 0.30, "fabric_velvet", _SOFT_SEAT + ("rattan",)),
    "Office Chair": ObjectPrior("Cadeira de Escritório", "furniture", "floor", "roundedBox", (0.54, 0.72), (0.78, 1.18), False, False, "office_chair", 0.30, "fabric_linen", ("fabric_linen", "leather", "plastic_matte", "metal_dark")),
    "Chair": ObjectPrior("Cadeira", "furniture", "floor", "roundedBox", (0.44, 0.68), (0.68, 0.98), False, False, "chair", 0.32, "wood_oak", ("wood_oak", "wood_walnut", "plastic_matte", "fabric_linen", "fabric_velvet", "leather", "metal_dark", "rattan")),
    "Stool": ObjectPrior("Banqueta / Pufe", "furniture", "floor", "cylinder", (0.32, 0.50), (0.36, 0.78), False, True, "stool", 0.36, "wood_oak", ("wood_oak", "wood_walnut", "fabric_boucle", "fabric_velvet", "leather", "plastic_matte", "metal_dark")),
    "Bench": ObjectPrior("Banco", "furniture", "floor", "roundedBox", (0.36, 0.55), (0.40, 0.65), False, False, "desk", 0.36, "wood_oak", _WOOD_FURN + _SOFT_SEAT),
    "Desk": ObjectPrior("Mesa / Escrivaninha", "furniture", "floor", "box", (0.48, 0.80), (0.58, 0.82), True, False, "desk", 0.30, "wood_oak", _TABLE_MAT),
    "Dinning Table": ObjectPrior("Mesa de Jantar", "furniture", "floor", "box", (0.75, 1.15), (0.70, 0.82), False, False, "desk", 0.30, "wood_walnut", _TABLE_MAT),
    "Coffee Table": ObjectPrior("Mesa de Centro", "furniture", "floor", "box", (0.48, 0.82), (0.30, 0.55), False, False, "coffee_table", 0.30, "wood_oak", _TABLE_MAT),
    "Side Table": ObjectPrior("Mesa Lateral", "furniture", "floor", "cylinder", (0.38, 0.62), (0.42, 0.68), False, True, "desk", 0.34, "wood_oak", _TABLE_MAT),
    "Nightstand": ObjectPrior("Criado-mudo", "storage", "floor", "box", (0.38, 0.55), (0.42, 0.70), True, False, "nightstand", 0.30, "wood_walnut", _STORAGE_MAT),
    "Dresser": ObjectPrior("Cômoda", "storage", "floor", "box", (0.38, 0.55), (0.62, 1.18), True, False, "dresser", 0.30, "wood_walnut", _STORAGE_MAT),
    "Wardrobe": ObjectPrior("Guarda-roupa", "storage", "floor", "box", (0.50, 0.68), (1.75, 2.38), True, False, "wardrobe", 0.30, "wood_oak", _STORAGE_MAT),
    "Bookcase": ObjectPrior("Estante de Livros", "storage", "floor", "box", (0.28, 0.42), (1.10, 2.35), True, False, "bookcase", 0.30, "wood_oak", _STORAGE_MAT),
    "TV Stand": ObjectPrior("Rack / Painel de TV", "storage", "floor", "box", (0.36, 0.52), (0.38, 0.68), True, False, "tv_stand", 0.30, "wood_walnut", _STORAGE_MAT),
    "Cabinet/shelf": ObjectPrior("Armário / Prateleira", "storage", "floor", "box", (0.34, 0.58), (0.45, 2.25), True, False, "cabinet", 0.32, "wood_walnut", _STORAGE_MAT),
    "Storage box": ObjectPrior("Caixa Organizadora", "storage", "any", "roundedBox", (0.24, 0.50), (0.15, 0.45), False, False, None, 0.42, "plastic_matte", ("plastic_matte", "rattan", "fabric_linen", "wood_oak")),
    "Carpet": ObjectPrior("Tapete", "textile", "floor", "plane", (1.20, 3.60), (0.01, 0.03), False, False, "carpet", 0.30, "rug_woven", _RUG_MAT),
    "Pillow": ObjectPrior("Travesseiro / Almofada", "textile", "surface", "cushion", (0.14, 0.38), (0.14, 0.44), False, False, "pillow", 0.36, "fabric_linen", _SOFT_SEAT),
    "Blanket": ObjectPrior("Manta / Cobertor", "textile", "surface", "roundedBox", (0.40, 1.50), (0.04, 0.18), False, False, None, 0.48, "fabric_boucle", _TEXTILE_MAT),
    "Towel": ObjectPrior("Toalha", "textile", "any", "roundedBox", (0.05, 0.25), (0.15, 0.80), False, False, None, 0.50, "fabric_linen", ("fabric_linen", "fabric_boucle")),
    "Curtain": ObjectPrior("Cortina", "textile", "wall", "box", (0.08, 0.18), (1.30, 2.75), True, False, "curtain", 0.30, "fabric_linen", ("fabric_linen", "fabric_velvet", "plastic_matte")),
    "Lamp": ObjectPrior("Luminária / Abajur", "lighting", "any", "cylinder", (0.18, 0.40), (0.24, 0.72), False, True, "lamp", 0.30, "fabric_linen", ("fabric_linen", "ceramic", "metal_brushed", "metal_dark", "glass", "rattan", "wood_oak")),
    "Floor Lamp": ObjectPrior("Luminária de Piso", "lighting", "floor", "cylinder", (0.24, 0.55), (1.15, 2.05), False, False, "lamp", 0.30, "metal_brushed", ("metal_brushed", "metal_dark", "fabric_linen", "glass")),
    "Ceiling Lamp": ObjectPrior("Luminária de Teto", "lighting", "ceiling", "box", (0.18, 0.65), (0.04, 0.45), False, False, "ceiling_lamp", 0.30, "plastic_matte", ("plastic_matte", "glass", "metal_brushed", "metal_dark")),
    "Monitor/TV": ObjectPrior("Monitor / TV", "electronics", "any", "box", (0.05, 0.18), (0.28, 1.15), False, False, "tv", 0.30, "screen_glass", ("screen_glass", "metal_dark", "plastic_matte")),
    "Laptop": ObjectPrior("Notebook", "electronics", "surface", "box", (0.20, 0.28), (0.14, 0.26), False, False, None, 0.38, "metal_brushed", ("metal_brushed", "metal_dark", "plastic_matte", "screen_glass")),
    "Keyboard": ObjectPrior("Teclado", "electronics", "surface", "box", (0.12, 0.18), (0.02, 0.04), False, False, None, 0.48, "plastic_matte", ("plastic_matte", "metal_dark")),
    "Mouse": ObjectPrior("Mouse", "electronics", "surface", "capsule", (0.09, 0.13), (0.03, 0.05), False, True, None, 0.56, "plastic_matte", ("plastic_matte", "metal_dark")),
    "Speaker": ObjectPrior("Caixa de Som", "electronics", "any", "roundedBox", (0.12, 0.35), (0.15, 1.00), False, False, None, 0.42, "metal_dark", ("metal_dark", "fabric_linen", "wood_walnut", "plastic_matte")),
    "Fan": ObjectPrior("Ventilador", "appliance", "any", "cylinder", (0.35, 1.15), (0.24, 1.35), False, True, "ceiling_fan", 0.36, "metal_dark", ("metal_dark", "metal_brushed", "plastic_matte", "wood_oak")),
    "Air Conditioner": ObjectPrior("Ar-condicionado", "appliance", "wall", "roundedBox", (0.18, 0.28), (0.24, 0.36), True, False, None, 0.38, "plastic_matte", ("plastic_matte",)),
    "Refrigerator": ObjectPrior("Geladeira", "appliance", "floor", "roundedBox", (0.60, 0.78), (1.40, 2.05), True, False, "wardrobe", 0.34, "metal_brushed", ("metal_brushed", "plastic_matte", "metal_dark")),
    "Microwave": ObjectPrior("Micro-ondas", "appliance", "surface", "roundedBox", (0.32, 0.44), (0.25, 0.36), True, False, None, 0.40, "metal_brushed", ("metal_brushed", "metal_dark", "plastic_matte")),
    "Oven": ObjectPrior("Fogão / Forno", "appliance", "floor", "box", (0.55, 0.70), (0.75, 0.95), True, False, None, 0.38, "metal_brushed", ("metal_brushed", "metal_dark", "plastic_matte")),
    "Sink": ObjectPrior("Pia / Bancada", "architecture", "wall", "box", (0.42, 0.62), (0.20, 0.90), True, False, None, 0.36, "ceramic", ("ceramic", "marble", "metal_brushed")),
    "Toilet": ObjectPrior("Vaso Sanitário", "architecture", "floor", "cylinder", (0.58, 0.72), (0.65, 0.85), True, False, None, 0.36, "ceramic", ("ceramic", "plastic_matte")),
    "Bathtub": ObjectPrior("Banheira", "architecture", "floor", "roundedBox", (0.70, 0.90), (0.48, 0.65), True, False, None, 0.36, "ceramic", ("ceramic", "plastic_matte", "marble")),
    "Washing Machine": ObjectPrior("Máquina de Lavar", "appliance", "floor", "roundedBox", (0.55, 0.68), (0.80, 0.95), True, False, None, 0.38, "plastic_matte", ("plastic_matte", "metal_brushed")),
    "Mirror": ObjectPrior("Espelho", "decor", "wall", "cylinder", (0.02, 0.05), (0.35, 1.80), True, False, "mirror", 0.30, "glass", ("glass", "metal_brushed", "wood_walnut")),
    "Picture/Frame": ObjectPrior("Quadro / Moldura", "decor", "wall", "box", (0.02, 0.05), (0.20, 1.60), True, False, "frame", 0.30, "wood_oak", ("wood_oak", "wood_walnut", "metal_dark", "plaster_matte")),
    "Blackboard/Whiteboard": ObjectPrior("Lousa / Quadro Negro", "furniture", "wall", "box", (0.03, 0.08), (0.80, 1.50), True, False, "blackboard", 0.30, "chalkboard", ("chalkboard", "plastic_matte", "glass")),
    "Clock": ObjectPrior("Relógio", "decor", "wall", "cylinder", (0.03, 0.06), (0.18, 0.65), True, True, "mirror", 0.38, "metal_dark", ("metal_dark", "wood_oak", "plastic_matte", "metal_brushed")),
    "Potted Plant": ObjectPrior("Planta em Vaso", "decor", "any", "cylinder", (0.14, 0.68), (0.15, 1.85), False, True, "plant", 0.30, "foliage", ("foliage", "terracotta", "ceramic")),
    "Vase": ObjectPrior("Vaso", "decor", "surface", "cylinder", (0.08, 0.24), (0.12, 0.55), False, True, "vase", 0.38, "ceramic", _POT_MAT + ("glass",)),
    "Flower": ObjectPrior("Arranjo Floral", "decor", "surface", "sphere", (0.10, 0.30), (0.12, 0.45), False, True, "vase", 0.48, "foliage", ("foliage", "ceramic", "fabric_linen")),
    "Book": ObjectPrior("Livro", "small", "surface", "roundedBox", (0.14, 0.28), (0.02, 0.14), False, False, None, 0.46, "plaster_matte", ("plaster_matte", "fabric_linen", "plastic_matte")),
    "Trash bin Can": ObjectPrior("Lixeira", "small", "floor", "cylinder", (0.20, 0.36), (0.26, 0.60), False, True, None, 0.42, "plastic_matte", ("plastic_matte", "metal_brushed", "metal_dark", "rattan")),
    "Cup": ObjectPrior("Xícara / Copo", "small", "surface", "cylinder", (0.07, 0.11), (0.07, 0.14), False, True, None, 0.50, "ceramic", ("ceramic", "glass", "plastic_matte")),
    "Bottle": ObjectPrior("Garrafa / Vaso", "small", "surface", "cylinder", (0.06, 0.14), (0.16, 0.38), False, True, "vase", 0.52, "glass", ("glass", "ceramic", "plastic_matte")),
    "Bowl": ObjectPrior("Tigela", "small", "surface", "cylinder", (0.12, 0.28), (0.05, 0.15), False, True, None, 0.52, "ceramic", ("ceramic", "wood_oak", "glass")),
    "Plate": ObjectPrior("Prato / Bandeja", "small", "surface", "cylinder", (0.14, 0.35), (0.01, 0.04), False, True, None, 0.58, "ceramic", ("ceramic", "wood_oak", "metal_brushed")),
    "Candle": ObjectPrior("Vela", "small", "surface", "cylinder", (0.05, 0.12), (0.06, 0.25), False, True, None, 0.52, "ceramic", ("ceramic", "glass")),
    "Backpack": ObjectPrior("Mochila", "small", "any", "roundedBox", (0.15, 0.30), (0.35, 0.55), False, False, None, 0.45, "fabric_linen", ("fabric_linen", "leather")),
    "Suitcase": ObjectPrior("Mala", "storage", "floor", "roundedBox", (0.22, 0.36), (0.48, 0.80), False, False, None, 0.45, "plastic_matte", ("plastic_matte", "fabric_linen", "leather")),
    "Luggage": ObjectPrior("Mala", "storage", "floor", "roundedBox", (0.22, 0.36), (0.48, 0.80), False, False, None, 0.45, "plastic_matte", ("plastic_matte", "fabric_linen", "leather")),
    "Guitar": ObjectPrior("Violão / Guitarra", "decor", "any", "roundedBox", (0.10, 0.16), (0.90, 1.15), False, False, None, 0.45, "wood_walnut", ("wood_oak", "wood_walnut", "wood_dark")),
    "Printer": ObjectPrior("Impressora", "electronics", "surface", "roundedBox", (0.30, 0.45), (0.18, 0.36), False, False, None, 0.42, "plastic_matte", ("plastic_matte", "metal_dark")),
    "Radiator": ObjectPrior("Aquecedor", "appliance", "wall", "box", (0.08, 0.18), (0.45, 0.85), True, False, None, 0.42, "metal_brushed", ("metal_brushed", "plastic_matte", "metal_dark")),
    "Basket": ObjectPrior("Cesto", "storage", "floor", "cylinder", (0.26, 0.48), (0.24, 0.55), False, True, None, 0.42, "rattan", ("rattan", "fabric_linen", "plastic_matte")),
    "Window": ObjectPrior("Janela", "architecture", "wall", "box", (0.08, 0.16), (0.80, 2.30), True, False, None, 0.34, "glass", ("glass",)),
    "Door": ObjectPrior("Porta", "architecture", "wall", "box", (0.06, 0.14), (1.95, 2.28), True, False, "door", 0.34, "wood_walnut", _STORAGE_MAT),
    "Table": ObjectPrior("Mesa", "furniture", "floor", "box", (0.55, 0.90), (0.62, 0.82), False, False, "desk", 0.32, "wood_oak", _TABLE_MAT),
}

# Strict outdoor / vehicles / animals / clothing / tiny-noise blocklist
IGNORED_LABELS = {
    # People & wearable items
    "Person", "Sneakers", "Leather Shoes", "Glasses", "Hat", "Tie", "Gloves",
    "Watch", "Belt", "Handbag/Satchel", "Slippers", "Sandals", "High Heels",
    "Boots", "Jeans", "Shorts", "Skirt", "Coat", "Suit", "Dress", "Shirt",
    "Sweater", "Other Shoes", "Other Balls", "Helmet", "Mask", "Scarf", "Socks",
    "Hair Dryer", "Toothbrush", "Necklace", "Bracelet", "Ring", "Earrings",
    "Swimwear", "Underwear", "Pajamas", "Apron", "Bow Tie", "Leather Jacket",
    # Tiny desk clutter / parts
    "Cell Phone", "Tap", "Switch", "Pen/Pencil", "Eraser", "Ruler", "Stapler",
    "Scissors", "Paper", "Trophy", "Power outlet", "Lightbulb", "Remote",
    "Fork", "Knife", "Spoon", "Chopsticks", "Napkin", "Wallet/Purse", "Key",
    "Toothpaste", "Soap", "Shampoo", "Comb", "Lipstick", "Cosmetics",
    "Apple", "Orange", "Banana", "Bread", "Cake", "Pizza", "Sandwich", "Food",
    "Fruit", "Vegetable", "Egg", "Cheese", "Meat", "Carrot", "Broccoli",
    # Outdoor vehicles / nature / street (prevents hallucinated Boat/Car/Tree indoors!)
    "Boat", "Ship", "Sailboat", "Canoe", "Airplane", "Helicopter", "Train",
    "Car", "SUV", "Van", "Truck", "Bus", "Pickup Truck", "Fire Truck",
    "Ambulance", "Trolley", "Motorcycle", "Bicycle", "Tricycle", "Scooter",
    "Machinery Vehicle", "Formula 1", "Rickshaw", "Carriage", "Subway",
    "Tree", "Palm Tree", "Grass", "Cloud", "Sky", "Mountain", "River", "Sea",
    "House", "Building", "Tower", "Bridge", "Fence", "Tent", "Umbrella",
    "Street Lights", "Traffic Light", "Traffic sign", "Crosswalk Sign",
    "Stop Sign", "Parking meter", "Fire Hydrant", "Flag", "Billboard",
    "Kite", "Surfboard", "Skis", "Snowboard", "Skateboard", "Parachute",
    "Balloon", "Frisbee", "Baseball Bat", "Baseball Glove", "Tennis Racket",
    # Animals
    "Dog", "Cat", "Bird", "Horse", "Cow", "Sheep", "Elephant", "Bear",
    "Zebra", "Giraffe", "Chicken", "Duck", "Fish", "Pig", "Goat", "Monkey",
    "Deer", "Rabbit", "Lion", "Tiger", "Panda", "Penguin", "Wild Bird",
    "Pigeon", "Butterfly", "Insect", "Camel", "Donkey", "Llama", "Turtle",
    # Misc placeholders
    "N/A", "background", "Other Fish", "Other Invertebrates", "Picture/Frame" if False else "",
}
IGNORED_LABELS.discard("")

DEFAULT_PRIOR = ObjectPrior("Objeto", "other", "any", "roundedBox", (0.20, 0.65), (0.15, 1.20), False, False, None, 0.50, "plaster_matte", ())

# Canonicalization across Objects365 synonyms / typos
OBJ365_TO_CANONICAL = {
    "Tea Table": "Coffee Table",
    "Bin": "Trash bin Can",
    "Printer/Scanner": "Printer",
    "Luggage": "Suitcase",
    "Wine Glass": "Cup",
    "Coffee Cup": "Cup",
    "Mug": "Cup",
    "Sofa": "Couch",
    "Armchair": "Armchair",
    "Bookshelf": "Bookcase",
    "Bookcase": "Bookcase",
    "Wardrobe": "Wardrobe",
    "Dresser": "Dresser",
    "Chest of Drawers": "Dresser",
    "Television": "Monitor/TV",
    "TV": "Monitor/TV",
    "Painting": "Picture/Frame",
    "Whiteboard": "Blackboard/Whiteboard",
    "Blackboard": "Blackboard/Whiteboard",
    "Chandelier": "Ceiling Lamp",
    "Pendant": "Ceiling Lamp",
    "Ceiling Fan": "Fan",
    "Potted Plant": "Potted Plant",
    "Dining Table": "Dinning Table",
    "Computer Monitor": "Monitor/TV",
    "Laptop": "Laptop",
    "Curtain": "Curtain",
    "Drapery": "Curtain",
    "Blinds": "Curtain",
    "Blind": "Curtain",
    "Gas stove": "Oven",
    "Stove": "Oven",
    "Stand": "Side Table",
    "End Table": "Side Table",
    "Ottoman": "Stool",
    "Pouf": "Stool",
    "Cushion": "Pillow",
    "Rug": "Carpet",
    "Mat": "Carpet",
    "Doormat": "Carpet",
    "Cupboard": "Cabinet/shelf",
    "Shelf": "Cabinet/shelf",
    "Cabinet": "Cabinet/shelf",
    "Closet": "Wardrobe",
    "Sideboard": "Dresser",
    "Counter": "Cabinet/shelf",
    "File Cabinet": "Cabinet/shelf",
}

# COCO (RF-DETR / RT-DETR) lowercase -> canonical label
COCO_TO_CANONICAL = {
    "bed": "Bed",
    "couch": "Couch",
    "sofa": "Couch",
    "chair": "Chair",
    "dining table": "Dinning Table",
    "diningtable": "Dinning Table",
    "table": "Table",
    "desk": "Desk",
    "tv": "Monitor/TV",
    "tvmonitor": "Monitor/TV",
    "laptop": "Laptop",
    "keyboard": "Keyboard",
    "mouse": "Mouse",
    "potted plant": "Potted Plant",
    "pottedplant": "Potted Plant",
    "vase": "Vase",
    "book": "Book",
    "clock": "Clock",
    "bottle": "Bottle",
    "cup": "Cup",
    "wine glass": "Cup",
    "bowl": "Bowl",
    "refrigerator": "Refrigerator",
    "microwave": "Microwave",
    "oven": "Oven",
    "sink": "Sink",
    "toilet": "Toilet",
    "bench": "Bench",
    "mirror": "Mirror",
    "window": "Window",
    "door": "Door",
    "backpack": "Backpack",
    "suitcase": "Suitcase",
}

# ADE20K (SegFormer-B2, 150 classes) stripped lowercase -> canonical indoor label
ADE20K_TO_CANONICAL = {
    "bed": "Bed",
    "sofa": "Couch",
    "armchair": "Armchair",
    "swivel chair": "Office Chair",
    "chair": "Chair",
    "seat": "Chair",
    "stool": "Stool",
    "ottoman": "Stool",
    "bench": "Bench",
    "desk": "Desk",
    "table": "Table",
    "coffee table": "Coffee Table",
    "pool table": "Table",
    "cabinet": "Cabinet/shelf",
    "shelf": "Cabinet/shelf",
    "bookcase": "Bookcase",
    "chest of drawers": "Dresser",
    "wardrobe": "Wardrobe",
    "buffet": "Dresser",
    "counter": "Cabinet/shelf",
    "countertop": "Cabinet/shelf",
    "kitchen island": "Cabinet/shelf",
    "rug": "Carpet",
    "pillow": "Pillow",
    "cushion": "Pillow",
    "blanket": "Blanket",
    "towel": "Towel",
    "curtain": "Curtain",
    "blind": "Curtain",
    "lamp": "Lamp",
    "sconce": "Lamp",
    "chandelier": "Ceiling Lamp",
    "light": "Ceiling Lamp",
    "fan": "Fan",
    "television receiver": "Monitor/TV",
    "monitor": "Monitor/TV",
    "screen": "Monitor/TV",
    "computer": "Monitor/TV",
    "crt screen": "Monitor/TV",
    "painting": "Picture/Frame",
    "poster": "Picture/Frame",
    "mirror": "Mirror",
    "clock": "Clock",
    "plant": "Potted Plant",
    "flower": "Potted Plant",
    "pot": "Vase",
    "vase": "Vase",
    "book": "Book",
    "bottle": "Bottle",
    "glass": "Cup",
    "plate": "Plate",
    "ashcan": "Trash bin Can",
    "box": "Storage box",
    "basket": "Basket",
    "refrigerator": "Refrigerator",
    "microwave": "Microwave",
    "oven": "Oven",
    "stove": "Oven",
    "sink": "Sink",
    "toilet": "Toilet",
    "bathtub": "Bathtub",
    "shower": "Bathtub",
    "washer": "Washing Machine",
    "dishwasher": "Washing Machine",
    "radiator": "Radiator",
    "door": "Door",
    "windowpane": "Window",
    "fireplace": "Cabinet/shelf",
    "bannister": "Cabinet/shelf",
    "bulletin board": "Blackboard/Whiteboard",
    "signboard": "Picture/Frame",
    "bag": "Backpack",
    "case": "Cabinet/shelf",
}

ADE20K_ARCH_NAMES = {
    "wall", "floor", "ceiling", "windowpane", "door", "stairs", "stairway",
    "column", "pillar", "step", "escalator", "railing", "bannister", "railing",
}
ADE20K_OUTDOOR_NAMES = {
    "sky", "tree", "grass", "road", "sidewalk", "earth", "mountain", "water",
    "sea", "river", "field", "rock", "sand", "building", "house", "skyscraper",
    "car", "bus", "truck", "van", "boat", "ship", "airplane", "bicycle",
    "fence", "bridge", "tower", "path", "dirt track", "hill", "palm", "snow",
    "lake", "waterfall", "hovel", "awning", "streetlight", "traffic light",
    "runway", "pier", "grandstand", "land",
}
# SegFormer classes we rescue as 3D objects if no 2D detector caught them
ADE20K_RESCUE_CANONICAL = {
    "Curtain", "Door", "Bed", "Couch", "Armchair", "Office Chair", "Chair",
    "Desk", "Table", "Coffee Table", "Dresser", "Wardrobe", "Bookcase",
    "Cabinet/shelf", "TV Stand", "Nightstand", "Carpet", "Mirror",
    "Picture/Frame", "Blackboard/Whiteboard", "Monitor/TV", "Ceiling Lamp",
    "Lamp", "Fan", "Potted Plant", "Refrigerator", "Oven", "Sink", "Toilet",
    "Bathtub", "Washing Machine", "Radiator", "Stool", "Bench", "Clock",
}

# Semantic conflict groups for WBF & cross-class 2D/3D NMS
# (objects in the same group overlapping heavily are the same physical object)
CONFLICT_GROUP_OF: dict[str, str] = {}
for _gname, _members in [
    ("table", ("Desk", "Dinning Table", "Coffee Table", "Side Table", "Table")),
    ("seat", ("Chair", "Armchair", "Office Chair", "Stool", "Bench", "Couch")),
    ("storage", ("Cabinet/shelf", "Dresser", "Wardrobe", "Bookcase", "TV Stand", "Nightstand", "Refrigerator")),
    ("display", ("Monitor/TV", "Laptop")),
    ("art", ("Picture/Frame", "Blackboard/Whiteboard", "Mirror")),
    ("lamp", ("Lamp", "Floor Lamp", "Ceiling Lamp")),
    ("plant", ("Potted Plant", "Flower", "Vase")),
    ("vessel", ("Vase", "Bottle", "Cup", "Bowl", "Plate")),
    ("soft", ("Pillow", "Blanket")),
    ("window", ("Window", "Door")),
]:
    for _m in _members:
        CONFLICT_GROUP_OF[_m] = _gname

LABEL_ALIASES = {
    "Dinning Table": "Dining Table",
    "Trash bin Can": "Trash Bin",
    "Cabinet/shelf": "Cabinet / Shelf",
    "Picture/Frame": "Picture Frame",
    "Monitor/TV": "Monitor / TV",
    "Blackboard/Whiteboard": "Blackboard / Whiteboard",
}


def canonicalize_obj365(raw_label: str) -> str:
    return OBJ365_TO_CANONICAL.get(raw_label, raw_label)


def canonicalize_coco(raw_label: str) -> str | None:
    return COCO_TO_CANONICAL.get(raw_label.strip().lower())


def canonicalize_ade20k(raw_label: str) -> str | None:
    return ADE20K_TO_CANONICAL.get(raw_label.strip().lower())


def get_prior(raw_label: str) -> ObjectPrior:
    return OBJECT_PRIORS.get(raw_label, DEFAULT_PRIOR)


def clean_label_en(raw_label: str) -> str:
    return LABEL_ALIASES.get(raw_label, raw_label)


def same_conflict_group(a: str, b: str) -> bool:
    if a == b:
        return True
    ga = CONFLICT_GROUP_OF.get(a)
    gb = CONFLICT_GROUP_OF.get(b)
    return ga is not None and ga == gb
