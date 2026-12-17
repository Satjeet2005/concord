"""Forty fictional vendors across eight states, deterministic from the seed."""

import random
from typing import Any

from faker import Faker

from .gstin import STATE_CODES, make_gstin
from .ids import det_id

# Eight states; 29 (Karnataka) and 27 (Maharashtra) are the buyer's states,
# so intra-state supply exists.
VENDOR_STATES = ["29", "27", "07", "33", "24", "36", "09", "19"]
VENDORS_PER_STATE = 5

_CITIES = {
    "29": ["Bengaluru", "Mysuru", "Hubballi", "Mangaluru", "Belagavi"],
    "27": ["Mumbai", "Pune", "Nagpur", "Nashik", "Thane"],
    "07": ["New Delhi", "Okhla", "Rohini", "Dwarka", "Karol Bagh"],
    "33": ["Chennai", "Coimbatore", "Madurai", "Tiruchirappalli", "Salem"],
    "24": ["Ahmedabad", "Surat", "Vadodara", "Rajkot", "Gandhinagar"],
    "36": ["Hyderabad", "Secunderabad", "Warangal", "Karimnagar", "Nizamabad"],
    "09": ["Lucknow", "Kanpur", "Noida", "Agra", "Varanasi"],
    "19": ["Kolkata", "Howrah", "Siliguri", "Durgapur", "Asansol"],
}
_TRADES = [
    "Enterprises", "Traders", "Industries", "Supplies", "Distributors", "Solutions",
    "Systems", "Agencies", "Associates", "Technologies", "Impex", "Mart",
]  # fmt: skip
_SUFFIXES = ["Pvt Ltd", "Private Limited", "LLP", "Ltd"]
_BANKS = ["HDFC", "ICIC", "SBIN", "UTIB", "KKBK", "PUNB", "BARB", "YESB"]
_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"


def generate_vendors(seed: int) -> list[dict[str, Any]]:
    rng = random.Random(f"{seed}:vendors")
    fake = Faker("en_IN")
    fake.seed_instance(seed)

    vendors: list[dict[str, Any]] = []
    names: set[str] = set()
    pans: set[str] = set()
    index = 0
    for state in VENDOR_STATES:
        for k in range(VENDORS_PER_STATE):
            while True:
                surname = fake.last_name().replace(" ", "").title()
                name = f"{surname} {rng.choice(_TRADES)} {rng.choice(_SUFFIXES)}"
                if name not in names:
                    break
            names.add(name)

            while True:
                # PAN: 3 letters, 'C' (company), initial of the name, 4 digits, 1 letter.
                pan = (
                    "".join(rng.choice(_UPPER) for _ in range(3))
                    + "C"
                    + surname[0].upper()
                    + f"{rng.randrange(10000):04d}"
                    + rng.choice(_UPPER)
                )
                if pan not in pans:
                    break
            pans.add(pan)

            account_len = rng.randrange(11, 17)
            account = str(rng.randrange(1, 10)) + "".join(
                str(rng.randrange(10)) for _ in range(account_len - 1)
            )
            ifsc = (
                rng.choice(_BANKS)
                + "0"
                + "".join(rng.choice("0123456789ABCDEFGHJKLMNPQRSTUVWXYZ") for _ in range(6))
            )

            vendors.append(
                {
                    "id": det_id("ven", seed, "vendor", index),
                    "name": name,
                    "city": _CITIES[state][k],
                    "state_code": state,
                    "state_name": STATE_CODES[state],
                    "pan": pan,
                    "gstin": make_gstin(state, pan, entity="1"),
                    # Synthetic plain account number; the API hashes it on import (0007 #11).
                    "bank_account": account,
                    "bank_ifsc": ifsc,
                }
            )
            index += 1
    return vendors
