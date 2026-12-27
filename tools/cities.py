"""Editorial choices about cities: what they are called, and which entries are not cities."""

# GeoNames feature codes to leave out: parts of a city, and places abandoned or in ruins.
NOT_CITIES = {"PPLX", "PPLL", "PPLS", "PPLQ", "PPLH", "PPLW", "PPLCH"}

# Names in these countries are written in another script. GeoNames spells them with marks few readers
# know ("Ghāziābād"), so use plain letters.
PLAIN = set("AE AF AM AZ BD BG BH BT BY CN DJ DZ EG EH ER ET GE GR IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK LY MA "
            "MK MM MN MR MV NP OM PK PS QA RU SA SD SO SY TH TJ TM TN TW UA UZ YE XK RS".split())
SOFT_SIGNS = {"RU", "UA", "BY", "KP", "AM", "KG", "KZ"}  # apostrophes here say nothing to an English reader

# GeoNames ids of places it calls parts of a city that are cities in their own right, or as well known as one.
CITIES_TOO = {
    5328041, 5341114, 5408076, 5332593, 5391945,  # Beverly Hills, Culver City, West Hollywood, Calabasas, San Fernando
    4673353, 4738606, 4741100, 4671524, 4376482, 5205377,  # Bellaire, University Park, West University Place, ...
    6619347, 11837657, 8504423, 11785389,  # Navi Mumbai, Ichikawa, Subang Jaya, Wah Cantt
    2153471, 2175411, 2176947, 2158867, 2169956,  # Penrith, Blacktown, Bankstown, Manly, Cronulla
    2144095, 2147914, 2153953, 2166144, 2169460, 2170079, 2170089,  # round Melbourne
    2147849, 2148928, 2171360, 2172832, 2207268,  # Surfers Paradise, Southport, Cleveland, Caboolture, Maroochydore
    2059124, 2070571,  # Wanneroo, Gosnells
}

# (GeoNames country code, GeoNames name) -> what to call it. Mostly the usual English name.
RENAME = {
    ("US", "New York City"): "New York", ("US", "Washington"): "Washington, D.C.", ("DE", "Köln"): "Cologne",
    ("DE", "Frankfurt am Main"): "Frankfurt", ("DE", "Hannover"): "Hanover", ("ES", "Sevilla"): "Seville",
    ("ES", "Donostia / San Sebastián"): "San Sebastián", ("MN", "Ulan Bator"): "Ulaanbaatar",
    ("BO", "Santa Cruz de la Sierra"): "Santa Cruz", ("MX", "León de los Aldama"): "León",
    ("MX", "Santiago de Querétaro"): "Querétaro", ("MX", "Acapulco de Juárez"): "Acapulco",
    ("MX", "Heroica Matamoros"): "Matamoros", ("MX", "Victoria de Durango"): "Durango",
    ("MX", "Xalapa de Enríquez"): "Xalapa", ("MX", "Pachuca de Soto"): "Pachuca", ("MX", "Tuxtla"): "Tuxtla Gutiérrez",
    ("AR", "San Miguel de Tucumán"): "Tucumán", ("IN", "Chānda"): "Chandrapur", ("IN", "Saugor"): "Sagar",
    ("IN", "Rajamahendravaram"): "Rajahmundry", ("CN", "Heshan"): "Yiyang", ("CN", "Longshan"): "Liaoyuan",
    ("CN", "Xincheng"): "Kuqa", ("CN", "Gujangbagh"): "Hotan", ("CN", "Laojunmiao"): "Yumen",
    ("CN", "Linxia Chengguanzhen"): "Linxia", ("CN", "Lianshan"): "Huludao", ("CN", "Ghulja"): "Yining",
    ("SA", "Madinah"): "Medina", ("SA", "Makkah"): "Mecca", ("KZ", "Karagandy"): "Karaganda", ("JP", "Minato City"): "Minato",
    ("BE", "Gent"): "Ghent", ("BE", "Brugge"): "Bruges", ("CH", "Luzern"): "Lucerne", ("CN", "Zhu Cheng City"): "Zhucheng",
}

# Parts of a city that GeoNames lists as cities, three wards of Tokyo it puts elsewhere in Japan, and a village it
# gives ten times its people.
DROP = {
    ("GB", "City of London"), ("US", "Downtown DC"), ("US", "North Stamford"), ("HK", "Victoria"), ("JP", "Aihara"),
    ("GN", "Camayenne"), ("IN", "Rasapudipalem"), ("IN", "Hanjishart"), ("IN", "Kanayannur"), ("PH", "Budta"),
    ("PH", "Malingao"), ("PH", "Mansilingan"), ("MY", "Kampung Baru Subang"), ("MY", "Kampung Larkin Lama"),
    ("CN", "Chéngguān Qū"), ("GB", "Saint Peters"),
    ("JP", "Minato"), ("JP", "Shinagawa"), ("JP", "Kotō"), ("PS", "Battir"),
}
NUMBERED = r"(Paris|Marseille|Lyon) \d+"  # city districts of France

# GeoNames gives these towns the population of the whole district round them, so take them to be small ...
DISTRICTS = {
    ("IN", "Amaravati"), ("IN", "Nowrangapur"), ("IN", "Kallakurichi"), ("IN", "Bilimora"), ("IN", "Gauriganj"),
    ("KE", "Kakamega"), ("ID", "Jepara"), ("ID", "Situbondo"), ("PK", "Arifwala"), ("PK", "Battagram"), ("PK", "Bannu"),
    ("PK", "Muzaffarabad"), ("PK", "Dera Ismail Khan"), ("PK", "Chunian"), ("PK", "Jalalpur Pirwala"), ("PK", "Pindi Bhattian"),
    ("PK", "Chak Jhumra"), ("PK", "Tando Bago"), ("PK", "Bhawana"), ("PK", "Sinjhoro"), ("BD", "Shibganj"), ("BD", "Natore"),
    ("BD", "Hathazari"), ("KH", "Takeo"), ("EG", "Esna"), ("NG", "Ogbia"), ("NG", "Gboko"), ("ET", "Warder"),
    ("MA", "Al Hoceima"), ("TZ", "Geita"),
}
DISTRICT_TOWN = 50000
# ... and these to have what the census says (2023 and 2011).
PEOPLE = {("PK", "Peshawar"): 1905000, ("IN", "Navi Mumbai"): 1120000}

# Natural Earth's spelling -> GeoNames', where neither lists the other's.
SAME = {"Shenyeng": "Shenyang", "Mudangiang": "Mudanjiang", "Yuci": "Jinzhong", "Zhaotang": "Zhaotong", "Zhanyi": "Qujing",
        "Xiangtai": "Xingtai", "Jiaojing": "Taizhou", "Ninde": "Ningde"}
