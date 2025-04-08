from . import Uniton
from termcolor import colored
import csv


def to_int(uniton):
    if isinstance(uniton, Uniton):
        return uniton.value
    elif isinstance(uniton, list):
        return [u.value for u in uniton if isinstance(u, Uniton)]

def find_common_fields(unitons):
    if not unitons:
        return {}

    common = dict(vars(unitons[0]))  # start with all fields from the first

    for u in unitons[1:]:
        u_fields = vars(u)
        for key in list(common.keys()):  # use list() to allow removal while iterating
            if key not in u_fields:
                common.pop(key)
                continue

            v1 = common[key]
            v2 = u_fields[key]

            # Normalize lists/sets for comparison
            if isinstance(v1, (list, set, tuple)) and isinstance(v2, (list, set, tuple)):
                if set(v1) != set(v2):
                    common.pop(key)
            else:
                if v1 != v2:
                    common.pop(key)

    return common

def dump_unitons_to_csv(unitons, filename='unitons.csv'):
    if not unitons:
        return

    # Use the first Uniton to get all field names
    sample = unitons[0]
    fieldnames = [key for key in vars(sample).keys() if not key.startswith('_')]

    with open(filename, mode='w', newline='') as file:
        writer = csv.DictWriter(file, fieldnames=fieldnames)
        writer.writeheader()
        for u in unitons:
            writer.writerow({field: getattr(u, field) for field in fieldnames})

def clean_print(uniton: Uniton):
    attrs = dir(uniton)
    print(colored(f"Uniton({uniton.value})", 'yellow'))
    for attr in attrs:
        if not attr.startswith('__') and not callable(getattr(uniton, attr)) and not attr == 'value':
            value = getattr(uniton, attr)
            if type(value) == list:
                if len(value) > 16:
                    print(f"\t{attr} ({_number(len(value))}): {_list(value[:16])}{_list('...')}")
                else:
                    print(f"\t{attr} ({_number(len(value))}): {_list(value)}")
            elif type(value) == bool:
                if value:
                    print(f"\t{attr}: {_bool(value)}")
            else:
                print(f"\t{attr}: {_number(value)}")
                
def query(unitons, **kwargs):
    def match(u):
        for key, expected in kwargs.items():
            if '__' in key:
                field, op = key.split('__', 1)
                actual = getattr(u, field, None)
                if op == 'contains' and isinstance(actual, list):
                    if expected not in actual:
                        return False
                elif op == 'gte' and isinstance(actual, (int, float)):
                    if actual >= expected:
                        return False
                elif op == 'lte' and isinstance(actual, (int, float)):
                    if actual <= expected:
                        return False
                elif op == 'eq' and isinstance(actual, (int, float)):
                    if actual == expected:
                        return False
                else:
                    raise ValueError(f"Unsupported operation: {key}")
            else:
                if getattr(u, key, None) != expected:
                    return False
        return True
    return [u for u in unitons if match(u)]


def _list(text):
    return colored(text, 'blue')

def _number(text):
    return colored(text, 'light_cyan')

def _bool(val):
    if val:
        return colored(val, 'green')
    else:
        return colored(val, 'red')