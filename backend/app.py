from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from pyproj.exceptions import ProjError

from .engine import PointInput, optimize_projection


ROOT = Path(__file__).resolve().parent.parent
app = FastAPI(title="CC Finder France PROJ API", version="1.0.0")
if (ROOT / "js").is_dir():
    app.mount("/js", StaticFiles(directory=ROOT / "js"), name="js")
if (ROOT / "css").is_dir():
    app.mount("/css", StaticFiles(directory=ROOT / "css"), name="css")


class PointModel(BaseModel):
    latitude: float | None = Field(default=None, allow_inf_nan=False)
    longitude: float | None = Field(default=None, allow_inf_nan=False)
    x: float | None = Field(default=None, allow_inf_nan=False)
    y: float | None = Field(default=None, allow_inf_nan=False)
    ellipsoidal_height: float | None = Field(default=None, allow_inf_nan=False)
    height_reference: Literal["ellipsoidal", "orthometric"] | None = None


class OptimizeRequest(BaseModel):
    source_crs: Literal["EPSG:4171", "EPSG:4326", "EPSG:2154"] = "EPSG:4326"
    points: list[PointModel] = Field(min_length=1, max_length=10000)
    optimization_method: Literal["MINIMAX", "RMS", "MEAN_ABSOLUTE"] = "MINIMAX"
    elevation_correction: bool = False
    maximum_distortion_ppm: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    tie_tolerance_ppm: float = Field(default=0.01, ge=0, allow_inf_nan=False)


@app.get("/")
def home() -> FileResponse:
    return FileResponse(ROOT / "index.html")


@app.post("/api/optimize")
def optimize(request: OptimizeRequest) -> dict:
    try:
        return optimize_projection(
            source_crs_code=request.source_crs,
            points=[PointInput(**point.model_dump()) for point in request.points],
            optimization_method=request.optimization_method,
            elevation_correction=request.elevation_correction,
            maximum_distortion_ppm=request.maximum_distortion_ppm,
            tie_tolerance_ppm=request.tie_tolerance_ppm,
        )
    except (ValueError, ProjError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
