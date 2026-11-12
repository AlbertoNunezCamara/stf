import os
import re

js_dir = r"c:\workspace\programacion\pagina torneos fortnite - copia\nuevo_simulador\js"

# 1. Map of what each file needs
dependencies = {
    'constants_utils.js': [],
    'Player.js': ['constants_utils.js'],
    'MatchPlayer.js': ['constants_utils.js', 'Player.js'],
    'Match.js': ['constants_utils.js', 'MatchPlayer.js'],
    'Simulation.js': ['constants_utils.js', 'Player.js', 'Match.js'],
    'main.js': ['constants_utils.js', 'Player.js', 'MatchPlayer.js', 'Match.js', 'Simulation.js']
}

# 2. Get exports from each file (already did this, but let's re-run carefully)
exports_map = {
    'constants_utils.js': ['mapGrid', 'heightGrid', 'RELIEVE_MAPA', 'charToHeight', 'charToType', 'getMapChar', 'CITY_AREAS', 'RARITIES', 'WEAPONS', 'ITEMS', 'CHEST_CHANCES', 'ITEM_POOL', 'SPOT_COORDS', 'isWithinSpotArea', 'getMapType', 'getHeight', 'isObstructed', 'analyzeMap', 'SPOTS', 'JUGADORES'],
    'Player.js': ['Player'],
    'MatchPlayer.js': ['MatchPlayer'],
    'Match.js': ['Match'],
    'Simulation.js': ['Simulation'],
    'main.js': [] # main.js doesn't need to be imported by anyone
}

for filename, deps in dependencies.items():
    path = os.path.join(js_dir, filename)
    with open(path, 'r', encoding='utf-8') as f:
        lines = f.readlines()
    
    # Remove all lines starting with 'import ' at the top
    content_lines = []
    in_imports = True
    for line in lines:
        if in_imports and (line.startswith('import ') or line.strip() == ''):
            continue
        else:
            in_imports = False
            content_lines.append(line)
    
    # Add correct imports
    new_imports = []
    for dep in deps:
        if dep in exports_map:
            symbols = exports_map[dep]
            if symbols:
                new_imports.append(f"import {{ {', '.join(symbols)} }} from './{dep}';\n")
    
    # Special cases for main.js exports used in other files (Simulation uses updateUI etc)
    # To break circularity, we should ideally move these to a UI controller, 
    # but for now let's just allow Simulation to import from main.js if needed.
    if filename == 'Simulation.js':
        new_imports.append("import { currentOpenMatchId, renderMatchMap, updateUI } from './main.js';\n")

    with open(path, 'w', encoding='utf-8') as f:
        f.writelines(new_imports)
        f.write("\n")
        f.writelines(content_lines)

print("Cleaned up imports.")
