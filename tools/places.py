"""Editorial choices about which places exist and what they are called."""

# Natural Earth map unit -> the playable place it is part of.
MERGE = {
    **dict.fromkeys(["England", "Scotland", "Wales", "Northern Ireland"], "United Kingdom"),
    **dict.fromkeys(["Flemish Region", "Walloon Region", "Brussels Capital Region"], "Belgium"),
    **dict.fromkeys(["Serbia", "Vojvodina"], "Serbia"),
    **dict.fromkeys(["Bosnia and Herzegovina", "Republic Srpska", "Brcko District"], "Bosnia and Herzegovina"),
    **dict.fromkeys(["Georgia", "Ajaria"], "Georgia"),
    **dict.fromkeys(["Iraq", "Iraqi Kurdistan"], "Iraq"),
    **dict.fromkeys(["Syria", "UNDOF"], "Syria"),
    **dict.fromkeys(["Gaza", "West Bank"], "Palestine"),
    **dict.fromkeys(["Somalia", "Puntland", "Somaliland"], "Somalia"),
    **dict.fromkeys(["Tanzania", "Zanzibar"], "Tanzania"),
    **dict.fromkeys(["Portugal", "Azores", "Madeira"], "Portugal"),
    **dict.fromkeys(["Papua New Guinea", "Bougainville"], "Papua New Guinea"),
    **dict.fromkeys(["Antigua", "Barbuda"], "Antigua and Barbuda"),
    **dict.fromkeys(["Cyprus", "Northern Cyprus", "Cyprus No Mans Area", "Akrotiri Sovereign Base Area",
                     "Dhekelia Sovereign Base Area"], "Cyprus"),
    "Korean Demilitarized Zone (north)": "North Korea",
    "Korean Demilitarized Zone (south)": "South Korea",
    "Baykonur Cosmodrome": "Kazakhstan",
    "US Naval Base Guantanamo Bay": "Cuba",
    "Siachen Glacier": "India",
}

# Disputed reefs, unclaimed slivers and uninhabited US islands.
DROP = {
    "Paracel Islands", "Spratly Islands", "Scarborough Reef", "Serranilla Bank", "Bajo Nuevo Bank (Petrel Is.)",
    "Bir Tawil", "Brazilian Island", "Southern Patagonian Ice Field", "Coral Sea Islands",
    "Ashmore and Cartier Islands", "Clipperton Island", "Navassa Island", "Johnston Atoll", "Jarvis Island",
    "Baker Island", "Howland Island", "Wake Atoll", "Midway Islands", "Palmyra Atoll", "Kingman Reef",
}

RENAME = {
    "Aland": "Åland", "Cabo Verde": "Cape Verde", "East Timor": "Timor-Leste", "eSwatini": "Eswatini",
    "Federated States of Micronesia": "Micronesia", "Hong Kong S.A.R.": "Hong Kong", "Macao S.A.R": "Macau",
    "Reunion": "Réunion", "Saint Barthelemy": "Saint Barthélemy", "São Tomé and Principe": "São Tomé and Príncipe",
    "The Bahamas": "Bahamas", "United States of America": "United States", "Vatican": "Vatican City",
    "United States Virgin Islands": "US Virgin Islands", "South Georgia and the Islands": "South Georgia",
    "Democratic Republic of the Congo": "DR Congo",
}

ALIASES = {
    "United States": ["USA", "US", "America", "United States of America", "the States"],
    "United Kingdom": ["UK", "Great Britain", "Britain", "England", "Scotland", "Wales", "Northern Ireland"],
    "DR Congo": ["Democratic Republic of the Congo", "DRC", "Congo Kinshasa", "Zaire", "Democratic Republic of Congo"],
    "Republic of the Congo": ["Congo Brazzaville", "Congo Republic", "Republic of Congo"],
    "Ivory Coast": ["Côte d'Ivoire"], "Eswatini": ["Swaziland"], "Timor-Leste": ["East Timor"],
    "Cape Verde": ["Cabo Verde"], "Czechia": ["Czech Republic"], "Myanmar": ["Burma"], "Turkey": ["Türkiye"],
    "North Macedonia": ["Macedonia"], "Netherlands": ["Holland"], "Vatican City": ["Vatican", "Holy See"],
    "United Arab Emirates": ["UAE", "Emirates"], "Central African Republic": ["CAR"],
    "Papua New Guinea": ["PNG"], "Bosnia and Herzegovina": ["Bosnia"], "Palestine": ["West Bank", "Gaza"],
    "Micronesia": ["Federated States of Micronesia"], "Russia": ["Russian Federation"],
    "South Korea": ["Republic of Korea"], "North Korea": ["DPRK"], "China": ["People's Republic of China", "PRC"],
    "Trinidad and Tobago": ["Trinidad"], "Antigua and Barbuda": ["Antigua"], "Macau": ["Macao"],
    "Saint Vincent and the Grenadines": ["Saint Vincent"], "Saint Kitts and Nevis": ["Saint Kitts"],
    "São Tomé and Príncipe": ["São Tomé"], "Curaçao": [], "Caribbean Netherlands": ["Bonaire", "Sint Eustatius", "Saba"],
    "US Virgin Islands": ["United States Virgin Islands", "USVI"], "British Virgin Islands": ["BVI"],
    "Saint Helena": ["Ascension Island", "Tristan da Cunha"], "Falkland Islands": ["Falklands", "Malvinas"],
    "Cocos (Keeling) Islands": ["Cocos Islands", "Keeling Islands"], "British Indian Ocean Territory": ["Chagos", "Diego Garcia"],
    "French Southern and Antarctic Lands": ["French Southern Territories", "Kerguelen"],
    "Guinea": ["Guinea Conakry"], "Ireland": ["Republic of Ireland", "Eire"], "Taiwan": ["Republic of China"],
    "Turks and Caicos Islands": ["Turks and Caicos"], "Northern Mariana Islands": ["Northern Marianas"],
    "South Georgia": ["South Georgia and the South Sandwich Islands"], "Syria": ["Syrian Arab Republic"],
    "Faroe Islands": ["Faroes"], "Cook Islands": ["Cooks"], "Saint Martin": ["St Martin"], "Greenland": ["Kalaallit Nunaat"],
    "Heard Island and McDonald Islands": ["Heard Island"], "Saint Pierre and Miquelon": ["Saint Pierre"],
    "Kaliningrad Oblast": ["Kaliningrad"], "Sri Lanka": ["Ceylon"], "Laos": ["Lao PDR"], "Kyrgyzstan": ["Kirghizia"], "Belarus": ["Belorussia"],
}

# Playable, but never chosen as a start or a destination, and the reverse.
NOT_TARGETS = {"Antarctica", "Kaliningrad Oblast"}
EXTRA_TARGETS = {
    "Palestine", "Kosovo", "Greenland", "United Kingdom", "Belgium", "Serbia", "Bosnia and Herzegovina", "Georgia",
    "Iraq", "Syria", "Somalia", "Tanzania", "Portugal", "Papua New Guinea", "Antigua and Barbuda", "France", "Norway",
    "Israel", "Cyprus", "Western Sahara",
}

# Real borders too short or too offset to survive in the 1:10m data.
EXTRA_BORDERS = [("Botswana", "Zambia"), ("China", "Macau")]

# Natural Earth's seven-colour scheme, adjusted where neighbours would match.
COLORS = {"Hong Kong": 6, "Macau": 6, "Palestine": 1, "Kaliningrad Oblast": 5}
