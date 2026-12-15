import re
from typing import Annotated, Literal

from pydantic import Field, model_validator

from app.schemas.base import Input, partial_model

GeofenceRadius = Annotated[int, Field(ge=10, le=500)]


class Location(Input):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class ContentInput(Input):
    name: str = Field(min_length=1, max_length=200)
    address: str | None = Field(default=None, max_length=500)
    description: str | None = Field(default=None, max_length=5000)
    introduction: str | None = Field(default=None, max_length=20000)
    text: str = Field(min_length=1, max_length=5000)


class AdministrativeAddress(Input):
    province_code: str | None = Field(default=None, pattern=r"^\d{1,2}$")
    province_name: str | None = Field(default=None, max_length=120)
    ward_code: str | None = Field(default=None, pattern=r"^\d{1,5}$")
    ward_name: str | None = Field(default=None, max_length=120)
    detail: str = Field(default="", max_length=500)

    def display(self):
        return ", ".join(part.strip() for part in (self.detail, self.ward_name, self.province_name) if part and part.strip())

    @model_validator(mode="after")
    def validate_units(self):
        if bool(self.province_code) != bool(self.province_name) or bool(self.ward_code) != bool(self.ward_name):
            raise ValueError("Administrative codes and names must be provided together.")
        if self.ward_code and not self.province_code:
            raise ValueError("A ward must belong to a province.")
        if len(self.display()) > 500:
            raise ValueError("The complete address must not exceed 500 characters.")
        return self


class PoiFields(Input):
    category: Literal["heritage", "museum", "religion", "architecture", "park", "food"]
    zone_id: str = Field(min_length=1, max_length=100)
    location: Location
    geofence_radius_m: GeofenceRadius = 30
    priority: int = Field(ge=0, le=10000, default=0)
    administrative_address: AdministrativeAddress | None = None


class PoiCreate(PoiFields):
    content: dict[str, ContentInput]

    @model_validator(mode="after")
    def validate_content(self):
        if "en" not in self.content or any(not re.fullmatch(r"[a-z]{2,3}(-[A-Z]{2})?", code) for code in self.content):
            raise ValueError("English content and valid locale codes are required.")
        return self


class Reason(Input):
    reason: str = Field(min_length=5, max_length=500)


class QrInput(Input):
    regenerate: bool = False

PoiPatch = partial_model("PoiPatch", PoiFields)
ContentPatch = partial_model("ContentPatch", ContentInput)
