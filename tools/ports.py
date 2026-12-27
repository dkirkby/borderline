"""Ports and canals for Seafaring.

PORTS are the 50 busiest by total cargo, in order, from the American Association of Port Authorities'
"World Port Rankings 2016", the last ranking it published with that many ports. Tonnage there is as each port
reports it (metric, freight or revenue tons), and a few big Chinese ports, such as Tangshan, are missing.
Amsterdam, 43rd, is left out: ships only reach it by the North Sea Canal.
"""

# Name, country, harbour, then any points a ship passes between the harbour and open water, as (lon, lat).
PORTS = [
    ("Shanghai", "China", (121.62, 31.36), (121.90, 31.22), (122.25, 31.08)),
    ("Singapore", "Singapore", (103.76, 1.27)),
    ("Guangzhou", "China", (113.62, 22.68), (113.72, 22.45), (113.85, 22.15)),
    ("Port Hedland", "Australia", (118.57, -20.31), (118.55, -20.15)),
    ("Ningbo", "China", (121.86, 29.95), (122.10, 29.80), (122.35, 29.72)),
    ("Rotterdam", "Netherlands", (4.13, 51.95), (3.98, 52.01)),
    ("Qingdao", "China", (120.25, 36.05)),
    ("Tianjin", "China", (117.78, 38.98)),
    ("Busan", "South Korea", (129.05, 35.10)),
    ("Dalian", "China", (121.66, 38.93)),
    ("Gwangyang", "South Korea", (127.70, 34.90), (127.78, 34.72)),
    ("Hong Kong", "Hong Kong", (114.12, 22.33), (114.16, 22.18)),
    ("South Louisiana", "United States", (-90.48, 30.05), (-90.20, 29.94), (-90.03, 29.92), (-89.93, 29.75), (-89.65, 29.50),
     (-89.40, 29.25), (-89.40, 28.93)),
    ("Port Klang", "Malaysia", (101.35, 3.00)),
    ("Xiamen", "China", (118.07, 24.45), (118.12, 24.38)),
    ("Houston", "United States", (-95.10, 29.73), (-94.97, 29.65), (-94.80, 29.38), (-94.62, 29.30)),
    ("Antwerp", "Belgium", (4.30, 51.28), (4.20, 51.37), (3.98, 51.41), (3.83, 51.37), (3.57, 51.41), (3.25, 51.45)),
    ("Nagoya", "Japan", (136.85, 35.04), (136.83, 34.75), (137.02, 34.56), (137.05, 34.40)),
    ("Shenzhen", "China", (114.28, 22.56), (114.38, 22.46)),
    ("Itaqui", "Brazil", (-44.38, -2.57)),
    ("Qinhuangdao", "China", (119.62, 39.91)),
    ("Ulsan", "South Korea", (129.39, 35.48), (129.48, 35.45)),
    ("Dubai", "United Arab Emirates", (55.03, 25.02)),
    ("Chiba", "Japan", (140.07, 35.57), (139.82, 35.42), (139.74, 35.25), (139.76, 35.05)),
    ("Newcastle", "Australia", (151.78, -32.91), (151.88, -32.95)),
    ("Dampier", "Australia", (116.72, -20.64), (116.70, -20.45)),
    ("Incheon", "South Korea", (126.60, 37.45), (126.45, 37.28)),
    ("Hamburg", "Germany", (9.93, 53.53), (9.60, 53.60), (9.38, 53.82), (9.10, 53.88), (8.70, 53.92), (8.20, 54.00)),
    ("Vancouver", "Canada", (-123.10, 49.30), (-123.30, 49.32)),
    ("Tubarão", "Brazil", (-40.24, -20.29)),
    ("Tanjung Pelepas", "Malaysia", (103.55, 1.35), (103.52, 1.24)),
    ("New York", "United States", (-74.05, 40.67), (-74.04, 40.56), (-73.90, 40.48)),
    ("Gladstone", "Australia", (151.25, -23.83), (151.42, -23.85)),
    ("Kaohsiung", "Taiwan", (120.28, 22.60)),
    ("Santos", "Brazil", (-46.30, -23.95), (-46.32, -24.05)),
    ("Itaguaí", "Brazil", (-43.83, -22.94), (-44.02, -23.08), (-44.05, -23.22)),
    ("Pyeongtaek", "South Korea", (126.82, 36.98), (126.65, 37.07), (126.42, 37.12)),
    ("Hay Point", "Australia", (149.30, -21.27)),
    ("Richards Bay", "South Africa", (32.05, -28.80), (32.15, -28.85)),
    ("Kitakyushu", "Japan", (130.88, 33.95)),
    ("Kobe", "Japan", (135.22, 34.67), (135.20, 34.55)),
    ("Algeciras", "Spain", (-5.43, 36.13)),
    ("Ho Chi Minh City", "Vietnam", (106.79, 10.76), (106.76, 10.66), (106.90, 10.52), (107.00, 10.35), (107.03, 10.22)),
    ("Ust-Luga", "Russia", (28.40, 59.68), (28.28, 59.76)),
    ("Paradip", "India", (86.68, 20.26)),
    ("Tokyo", "Japan", (139.79, 35.61), (139.82, 35.42), (139.74, 35.25), (139.76, 35.05)),
    ("Daesan", "South Korea", (126.35, 37.02)),
    ("Colombo", "Sri Lanka", (79.84, 6.95)),
    ("Osaka", "Japan", (135.42, 34.64), (135.30, 34.55)),
]

# A port adjoins every water its approach ends in or touches. These also count, though Natural Earth ends them a
# little way off.
ALSO = {"Kaohsiung": ["Taiwan Strait"]}

# Natural Earth draws these as slivers, so they get no shape of their own: only the way through, from a point in each water they join.
SLIVERS = {
    "Luzon Strait": {"South China Sea": (120.60, 21.30), "Philippine Sea": (122.40, 21.20)},
    "Drake Passage": {"South Atlantic Ocean": (-65.0, -57.3), "South Pacific Ocean": (-70.0, -57.8), "Southern Ocean": (-67.0, -61.5)},
}

# Ship canals, as bodies of water to sail through. Each path runs from the first water to the second.
CANALS = {
    "Suez Canal": {
        "place": "Egypt", "joins": ["Mediterranean Sea", "Gulf of Suez"], "aliases": ["Suez"],
        "path": [(32.37, 31.34), (32.31, 31.24), (32.32, 30.85), (32.31, 30.70), (32.31, 30.58), (32.34, 30.43), (32.40, 30.32),
                 (32.50, 30.24), (32.57, 30.12), (32.575, 29.98), (32.55, 29.88)],
    },
    "Panama Canal": {
        "place": "Panama", "joins": ["Caribbean Sea", "Gulf of Panama"], "aliases": [],
        "path": [(-79.92, 9.42), (-79.92, 9.27), (-79.90, 9.19), (-79.83, 9.18), (-79.77, 9.14), (-79.69, 9.11), (-79.66, 9.05),
                 (-79.61, 9.01), (-79.56, 8.94), (-79.52, 8.84)],
    },
}
