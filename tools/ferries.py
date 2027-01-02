"""The ferries of Overland and Around the world. tools/build_ferries.py works out where each one runs.

These are chosen by hand for the game, and most are not real services. The aims, which build_ferries.py checks:

- Every inhabited place without a land border has a ferry to its nearest neighbour, so nowhere is out of reach. EXCEPT
  lists those whose nearest neighbour makes little sense, and which go somewhere else instead.
- Countries with land borders have ferries where there is a believable way by sea, and not otherwise.
- No ferry joins two countries that share a land border.
- One or two long routes cross each ocean, so that there is a choice of ways around the world.

Each line has one place, then those it has ferries to. Each ferry is listed once and runs both ways.
"""

FERRIES = {
    # North Atlantic, North Sea and Baltic
    "Greenland": ["Canada", "Iceland"],
    "Faroe Islands": ["Iceland", "United Kingdom", "Denmark"],
    "Svalbard": ["Norway", "Russia"],
    "United Kingdom": ["France", "Belgium", "Netherlands", "Spain", "Norway", "Isle of Man", "Guernsey", "Jersey"],
    "Ireland": ["Isle of Man", "France"],
    "Guernsey": ["Jersey", "France"],
    "Jersey": ["France"],
    "Denmark": ["Norway", "Sweden", "Poland"],
    "Sweden": ["Germany", "Poland", "Lithuania", "Latvia", "Estonia", "Åland"],
    "Finland": ["Åland", "Estonia", "Germany"],
    "Kaliningrad Oblast": ["Russia"],
    # Mediterranean and Black Sea
    "Morocco": ["Gibraltar", "Portugal"],
    "Spain": ["Algeria", "Italy", "Western Sahara"],
    "France": ["Algeria", "Tunisia"],
    "Italy": ["Tunisia", "Malta", "Croatia", "Montenegro", "Albania", "Greece"],
    "Malta": ["Libya"],
    "Cyprus": ["Turkey", "Greece", "Syria", "Lebanon", "Israel"],
    "Greece": ["Egypt"],
    "Ukraine": ["Turkey", "Georgia"],
    "Bulgaria": ["Georgia"],
    "Russia": ["Turkey"],
    # Red Sea, the Gulf and the Caspian
    "Egypt": ["Jordan", "Saudi Arabia"],
    "Saudi Arabia": ["Sudan", "Eritrea"],
    "Yemen": ["Eritrea", "Djibouti", "Somalia"],
    "Iran": ["Kuwait", "Qatar", "United Arab Emirates", "Oman"],
    "Bahrain": ["Qatar", "Saudi Arabia"],
    "Oman": ["Pakistan"],
    "Azerbaijan": ["Turkmenistan", "Kazakhstan"],
    # Africa and the Indian Ocean
    "Cape Verde": ["Senegal", "Brazil"],
    "São Tomé and Príncipe": ["Equatorial Guinea", "Gabon"],
    "Nigeria": ["Equatorial Guinea"],
    "Saint Helena": ["Namibia", "Brazil"],
    "Comoros": ["Tanzania", "Mozambique", "Mayotte", "Madagascar"],
    "Madagascar": ["Mayotte", "Mozambique", "Seychelles", "Réunion", "Mauritius"],
    "Mauritius": ["Réunion", "Seychelles"],
    "Seychelles": ["Kenya", "Maldives"],
    "India": ["Maldives", "Sri Lanka", "Indonesia"],
    "Sri Lanka": ["Maldives"],
    # East and Southeast Asia
    "Japan": ["Russia", "South Korea", "China", "Taiwan", "Northern Mariana Islands"],
    "South Korea": ["China", "Russia"],
    "Taiwan": ["China", "Philippines"],
    "Hong Kong": ["Macau"],
    "Philippines": ["Malaysia", "Indonesia", "Palau"],
    "Singapore": ["Malaysia", "Indonesia"],
    "Thailand": ["Vietnam"],
    "Christmas Island": ["Indonesia", "Cocos (Keeling) Islands"],
    "Cocos (Keeling) Islands": ["Indonesia"],
    # Australia and the Pacific
    "Australia": ["Papua New Guinea", "Timor-Leste", "New Caledonia", "New Zealand", "Christmas Island"],
    "New Zealand": ["Norfolk Island", "Tonga"],
    "New Caledonia": ["Norfolk Island", "Vanuatu", "Fiji"],
    "Solomon Islands": ["Papua New Guinea", "Vanuatu", "Nauru"],
    "Fiji": ["Vanuatu", "Wallis and Futuna", "Tuvalu", "Tonga"],
    "Tonga": ["Wallis and Futuna", "Niue", "Samoa"],
    "American Samoa": ["Samoa", "Tokelau"],
    "Samoa": ["Tokelau", "Wallis and Futuna"],
    "Cook Islands": ["Kiribati", "French Polynesia", "Niue", "American Samoa"],
    "Kiribati": ["Tuvalu", "Nauru", "Marshall Islands", "United States"],
    "Micronesia": ["Palau", "Guam", "Marshall Islands", "Papua New Guinea"],
    "Guam": ["Northern Mariana Islands"],
    "Palau": ["Indonesia"],
    "Pitcairn Islands": ["French Polynesia", "Chile"],
    # The Americas
    "United States": ["Russia", "Bahamas", "Cuba", "Bermuda"],
    "Canada": ["Saint Pierre and Miquelon"],
    "Cuba": ["Bahamas", "Mexico", "Cayman Islands", "Jamaica", "Haiti"],
    "Jamaica": ["Cayman Islands", "Haiti", "Colombia"],
    "Turks and Caicos Islands": ["Bahamas", "Dominican Republic"],
    "Puerto Rico": ["Dominican Republic", "US Virgin Islands"],
    "US Virgin Islands": ["Sint Maarten"],
    "British Virgin Islands": ["US Virgin Islands", "Anguilla"],
    "Saint Martin": ["Anguilla", "Saint Barthélemy"],
    "Sint Maarten": ["Saint Barthélemy", "Caribbean Netherlands"],
    "Saint Kitts and Nevis": ["Caribbean Netherlands", "Antigua and Barbuda", "Montserrat"],
    "Montserrat": ["Antigua and Barbuda", "Guadeloupe"],
    "Guadeloupe": ["Martinique"],
    "Dominica": ["Guadeloupe", "Martinique"],
    "Saint Lucia": ["Martinique", "Barbados", "Saint Vincent and the Grenadines"],
    "Saint Vincent and the Grenadines": ["Barbados", "Grenada"],
    "Trinidad and Tobago": ["Grenada", "Barbados", "Venezuela", "Guyana"],
    "Curaçao": ["Caribbean Netherlands", "Aruba", "Venezuela"],
    "Aruba": ["Venezuela"],
    "Honduras": ["Belize"],
    "El Salvador": ["Nicaragua"],
    "Falkland Islands": ["Argentina", "Chile"],
    "Antarctica": ["Argentina", "Chile"],
}

# No ferries here, because (almost) nobody lives there.
UNINHABITED = ["Bouvet Island", "British Indian Ocean Territory", "French Southern and Antarctic Lands",
               "Heard Island and McDonald Islands", "Jan Mayen", "South Georgia"]

# Places without a land border whose nearest neighbour is no place to go by ferry, and why.
EXCEPT = {
    "Saint Helena": "Liberia is nearest, but only to Ascension Island. Ships have run to Namibia.",
}

# Ferries run between the closest points of two coasts unless given ports here, as [longitude, latitude]. These either
# would cross land, or would leave from an odd place.
PORTS = {
    ("France", "Algeria"): ([5.35, 43.29], [3.07, 36.78]),          # Marseille, Algiers
    ("France", "Tunisia"): ([5.35, 43.29], [10.30, 36.82]),         # Marseille, Tunis
    ("Italy", "Croatia"): ([13.51, 43.62], [16.44, 43.50]),         # Ancona, Split
    ("Ireland", "France"): ([-8.29, 51.83], [-3.97, 48.73]),        # Cork, Roscoff
    ("Finland", "Germany"): ([24.96, 60.15], [12.10, 54.18]),       # Helsinki, Rostock
    ("Faroe Islands", "Denmark"): ([-6.76, 62.01], [9.96, 57.60]),  # Torshavn, Hirtshals
    ("Kaliningrad Oblast", "Russia"): ([19.89, 54.65], [28.40, 59.70]),  # Baltiysk, Ust-Luga
    ("Svalbard", "Russia"): ([13.60, 78.06], [35.14, 69.20]),       # by Barentsburg, Teriberka
    ("Iran", "Kuwait"): ([50.81, 28.91], [48.14, 29.08]),           # Bushehr, Fahaheel
    ("Comoros", "Tanzania"): ([43.24, -11.69], [40.20, -10.23]),    # Moroni, Mtwara
    ("Ukraine", "Georgia"): ([30.75, 46.49], [41.64, 41.66]),       # Odesa, Batumi
    ("Thailand", "Vietnam"): ([102.90, 11.65], [103.97, 10.38]),    # Trat, Phu Quoc
}
