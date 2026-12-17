import json

from datagen.catalogue import generate_catalogue
from datagen.labels import Label, build_label, label_text
from datagen.plan import plan_all
from datagen.vendors import generate_vendors

PLANS = plan_all(42, generate_vendors(42), generate_catalogue(42))


def test_label_has_the_prd_shape_and_validates():
    plan = PLANS[0]
    label = build_label(plan)
    Label.model_validate(label)  # strict pydantic model
    assert set(label) >= {"caseId", "split", "layout", "seed", "injections", "invoices"}
    assert label["caseId"] == plan.case_id and label["seed"] == 42
    assert label["injections"] == []
    inv = label["invoices"][0]
    assert set(inv) == {"docFile", "fields", "lines", "expectedExceptions", "expectedRoute"}
    assert inv["expectedExceptions"] == [] and inv["expectedRoute"] == "ready"
    assert inv["docFile"] == "invoice_1.pdf"


def test_label_fields_carry_normalised_values_not_printed_text():
    plan = PLANS[0]
    f = build_label(plan)["invoices"][0]["fields"]
    h = plan.invoices[0].header
    assert f["invoice_date"] == h["invoice_date"] and len(f["invoice_date"]) == 10
    assert f["total_paise"] == h["total_paise"] and isinstance(f["total_paise"], int)
    assert f["place_of_supply"] == h["place_of_supply"]
    assert f["supplier_gstin"] == h["supplier_gstin"] and f["buyer_gstin"] == h["buyer_gstin"]
    for key in ("taxable_paise", "cgst_paise", "sgst_paise", "igst_paise"):
        assert isinstance(f[key], int)


def test_label_lines_follow_the_prd_example_keys():
    line = build_label(PLANS[0])["invoices"][0]["lines"][0]
    assert {"lineNo", "sku", "qtyMilli", "unitPricePaise", "gstRateBp", "poLineNo"} <= set(line)
    assert isinstance(line["qtyMilli"], int) and isinstance(line["unitPricePaise"], int)


def test_label_text_is_byte_identical_for_the_same_seed():
    again = plan_all(42, generate_vendors(42), generate_catalogue(42))
    for a, b in zip(PLANS, again, strict=True):
        assert label_text(a) == label_text(b)
        json.loads(label_text(a))


def test_label_text_is_stable_json_with_a_trailing_newline():
    text = label_text(PLANS[0])
    assert text.endswith("\n") and text == json.dumps(json.loads(text), indent=2) + "\n"


def test_every_case_labels_exactly_its_invoices_with_one_label_each():
    for p in PLANS:
        label = build_label(p)
        assert [i["docFile"] for i in label["invoices"]] == [
            f"invoice_{k + 1}.pdf" for k in range(len(p.invoices))
        ]
        assert label["poNumber"] == p.po.po_number and label["vendorId"] == p.po.vendor["id"]
