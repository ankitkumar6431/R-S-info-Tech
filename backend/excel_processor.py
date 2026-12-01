
import pandas as pd
import re


def _clean(v):
    if pd.isna(v):
        return ""
    return str(v).strip()


def parse_vendor_report(file_path):
    """
    Parse vendor-section Excel reports.

    Expected structure:
    - Vendor account and Name row
    - Item number and Product name header row
    - Period 1 purchase columns
    - Period 2 purchase columns

    Returns normalized item records and period labels.
    """

    raw = pd.read_excel(file_path, header=None, dtype=object)

    period_labels = []

    # Detect period labels
    for _, row in raw.iterrows():
        joined = " ".join(_clean(x) for x in row.tolist())

        m = re.search(
            r"Period\s*1\s*:\s*(.*?)(?=Period\s*2|$)",
            joined,
            re.I
        )

        if m and m.group(1).strip():
            period_labels.append(m.group(1).strip())

        m2 = re.search(
            r"Period\s*2\s*:\s*(.*)",
            joined,
            re.I
        )

        if m2 and m2.group(1).strip():
            period_labels.append(m2.group(1).strip())

    records = []

    current_vendor_id = ""
    current_vendor_name = ""
    header_seen = False

    def num(value):
        try:
            s = str(value).replace(",", "").replace("₹", "").strip()
            return float(s) if s else None
        except (ValueError, TypeError):
            return None

    # Read vendor and item records
    for _, row in raw.iterrows():

        vals = [_clean(x) for x in row.tolist()]
        joined = " ".join(vals).lower()

        # Detect vendor information
        if "vendor account" in joined and "name" in joined:

            for val in vals:

                if "vendor account" in val.lower():
                    current_vendor_id = re.sub(
                        r"vendor\s*account\s*:?\s*",
                        "",
                        val,
                        flags=re.I
                    ).strip()

                if val.lower().startswith("name"):
                    current_vendor_name = re.sub(
                        r"^name\s*:?\s*",
                        "",
                        val,
                        flags=re.I
                    ).strip()

            header_seen = False
            continue

        # Detect item table header
        if (
            any(v.lower() == "item number" for v in vals)
            and any(v.lower() == "product name" for v in vals)
        ):
            header_seen = True
            continue

        if not header_seen or not current_vendor_name:
            continue

        # Ignore empty and footer rows
        if not vals or not vals[0]:
            continue

        if vals[0].lower() in (
            "item number",
            "total",
            "grand total"
        ):
            continue

        # Ensure minimum 10 columns
        if len(vals) < 10:
            vals += [""] * (10 - len(vals))

        item_no = vals[0]
        product = vals[1]

        if not product:
            continue

        records.append({
    "vendor_id": current_vendor_id,
    "vendor_number": current_vendor_id,
    "vendor_name": current_vendor_name,
    "item_number": item_no,
    "product_name": product,
    "period1_quantity": num(vals[2]),
    "period1_unit": vals[3],
    "period1_purchase": num(vals[4]),
    "period2_quantity": num(vals[5]),
    "period2_unit": vals[8],
    "period2_purchase": num(vals[9]),
})

    return {
        "period_labels": period_labels,
        "records": records,
        "row_count": len(records),
    }
