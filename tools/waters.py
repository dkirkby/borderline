"""Names for Natural Earth's marine areas.

Every named polygon in ne_10m_geography_marine_polys is its own body of water, with exactly
the boundary Natural Earth gives it. Nothing here changes the shapes: this file only sets
display names, extra spellings, and which waters people think of as part of a bigger one.
"""

# Natural Earth name -> display name, where its English name is missing, odd or shared.
RENAME = {
    "North Atlantic Ocean": "North Atlantic Ocean", "South Atlantic Ocean": "South Atlantic Ocean",
    "North Pacific Ocean": "North Pacific Ocean", "South Pacific Ocean": "South Pacific Ocean",
    "Cook Inlet": "Cook Inlet", "Hangzhou Bay": "Hangzhou Bay", "Bo Hai": "Bohai Sea",
    "Amazon River": "Amazon River", "Yangtze River": "Yangtze River", "Straits of Florida": "Straits of Florida",
    "Strait of Singapore": "Singapore Strait", "Bab el Mandeb": "Bab-el-Mandeb", "Kaliningrad": "Curonian Lagoon",
    "Sognefjorden": "Sognefjord", "Uummannaq Fjord": "Uummannaq Fjord", "Lago de Maracaibo": "Lake Maracaibo",
}

# Names that cover several waters. Typing one picks whichever member is on the player's coast.
GROUPS = {
    "Atlantic Ocean": {"members": ["North Atlantic Ocean", "South Atlantic Ocean"], "aliases": ["Atlantic"]},
    "Pacific Ocean": {"members": ["North Pacific Ocean", "South Pacific Ocean"], "aliases": ["Pacific"]},
}

# Bigger body -> waters commonly thought of as part of it. Only used to explain, without
# penalty, that a name like "Mediterranean" needs to be more specific. Anything not listed
# is taken to be part of the listed water it shares most edge with.
PARTS = {
    "Arctic Ocean": ["Beaufort Sea", "Chukchi Sea", "East Siberian Sea", "Laptev Sea", "Kara Sea", "Barents Sea",
                     "Greenland Sea", "White Sea", "Lincoln Sea", "Northwest Passage"],
    "Atlantic Ocean": ["Bay of Biscay", "Gulf of Guinea", "Río de la Plata", "Labrador Sea", "Sargasso Sea", "Caribbean Sea",
                       "Gulf of Mexico", "North Sea", "Norwegian Sea", "Irish Sea", "English Channel", "Denmark Strait",
                       "Davis Strait", "Gulf of Saint Lawrence", "Scotia Sea", "Straits of Florida", "Bristol Channel",
                       "Sea of the Hebrides", "Gulf of Maine"],
    "Pacific Ocean": ["Philippine Sea", "Coral Sea", "Tasman Sea", "Solomon Sea", "Bismarck Sea", "Bering Sea",
                      "Gulf of Alaska", "Gulf of Panama", "Gulf of California", "Salish Sea", "South China Sea",
                      "East China Sea", "Yellow Sea", "Sea of Japan", "Sea of Okhotsk", "Luzon Strait", "Celebes Sea",
                      "Sulu Sea"],
    "Indian Ocean": ["Arabian Sea", "Bay of Bengal", "Laccadive Sea", "Andaman Sea", "Mozambique Channel",
                     "Great Australian Bight", "Timor Sea", "Red Sea", "Gulf of Aden", "Gulf of Oman", "Persian Gulf"],
    "Southern Ocean": ["Weddell Sea", "Ross Sea", "Amundsen Sea", "Bellingshausen Sea", "Drake Passage"],
    "Mediterranean Sea": ["Tyrrhenian Sea", "Adriatic Sea", "Ionian Sea", "Aegean Sea", "Ligurian Sea", "Balearic Sea",
                          "Alboran Sea", "Strait of Gibraltar", "Gulf of Lion", "Gulf of Gabès", "Gulf of Sidra"],
    "Aegean Sea": ["Sea of Crete"],
    "Black Sea": ["Sea of Azov"],
    "Sea of Marmara": ["Bosporus", "Dardanelles"],
    "Baltic Sea": ["Gulf of Finland", "Gulf of Bothnia", "Gulf of Riga", "Bay of Mecklenburg", "Curonian Lagoon",
                   "Szczecin Lagoon"],
    "Kattegat": ["Øresund"],
    "Red Sea": ["Gulf of Aqaba", "Gulf of Suez", "Bab-el-Mandeb"],
    "Caribbean Sea": ["Gulf of Honduras", "Yucatán Channel"],
    "Gulf of Mexico": ["Bay of Campeche"],
    "Gulf of Guinea": ["Bight of Benin", "Bight of Biafra"],
    "South China Sea": ["Gulf of Thailand", "Gulf of Tonkin", "Taiwan Strait"],
    "Yellow Sea": ["Bohai Sea"],
    "Arafura Sea": ["Gulf of Carpentaria"],
    "Hudson Bay": ["James Bay"],
}

# Shapes that only brush a coast at a corner: the Indian Ocean's edge meets New Zealand's Auckland Islands.
NOT_COASTS = {"Indian Ocean": ["New Zealand"]}

# Extra spellings. "Adriatic" for "Adriatic Sea" and "Bengal Bay" for "Bay of Bengal" are automatic.
ALIASES = {
    "North Atlantic Ocean": ["North Atlantic"], "South Atlantic Ocean": ["South Atlantic"],
    "North Pacific Ocean": ["North Pacific"], "South Pacific Ocean": ["South Pacific"],
    "Southern Ocean": ["Antarctic Ocean"], "Mediterranean Sea": ["the Med"],
    "Strait of Gibraltar": ["Straits of Gibraltar"], "Sea of the Hebrides": ["Inner Seas"],
    "English Channel": ["the Channel", "La Manche", "Strait of Dover"], "Øresund": ["The Sound", "Oresund"],
    "Gulf of Mexico": ["Gulf of America"], "Straits of Florida": ["Strait of Florida", "Florida Strait"],
    "Yucatán Channel": ["Yucatan Strait"], "Gulf of California": ["Sea of Cortez"], "Salish Sea": ["Puget Sound"],
    "Río de la Plata": ["River Plate", "La Plata"], "Strait of Magellan": ["Straits of Magellan"],
    "Gulf of Aqaba": ["Gulf of Eilat"], "Bab-el-Mandeb": ["Mandeb Strait"], "Persian Gulf": ["Arabian Gulf", "the Gulf"],
    "Laccadive Sea": ["Lakshadweep Sea"], "Andaman Sea": ["Burma Sea"], "Strait of Malacca": ["Straits of Malacca"],
    "Singapore Strait": ["Straits of Singapore", "Strait of Singapore"], "Gulf of Thailand": ["Gulf of Siam"],
    "South China Sea": ["West Philippine Sea"], "Taiwan Strait": ["Formosa Strait"], "Korea Strait": ["Tsushima Strait"],
    "Sea of Japan": ["East Sea"], "Bering Sea": ["Bering Strait"], "Celebes Sea": ["Sulawesi Sea"],
    "Molucca Sea": ["Maluku Sea"], "Ceram Sea": ["Seram Sea"], "Bosporus": ["Bosphorus"], "Dardanelles": ["Hellespont"],
    "Strait of Tartary": ["Tatar Strait"], "Baffin Bay": ["Nares Strait"], "Bohai Sea": ["Bo Hai", "Gulf of Bohai"],
    "Amazon River": ["Amazon"], "Yangtze River": ["Yangtze"], "Lake Maracaibo": ["Maracaibo"],
}
