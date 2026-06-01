from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.responses import JSONResponse
import tempfile
import os
from docling.document_converter import DocumentConverter
from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions
from docling.document_converter import PdfFormatOption

app = FastAPI(title="Docling Service")

# Initialize converter once at startup (expensive to create each time)
pipeline_options = PdfPipelineOptions()
pipeline_options.do_ocr = True              # OCR for scanned PDFs
pipeline_options.do_table_structure = True  # Understand tables

converter = DocumentConverter(
    format_options={
        InputFormat.PDF: PdfFormatOption(
            pipeline_options=pipeline_options
        )
    }
)

@app.get("/health")
def health():
    return {"status": "ok", "service": "docling"}

@app.post("/parse/pdf")
async def parse_pdf(file: UploadFile = File(...)):
    # Save uploaded file to a temp location
    # Docling needs a file path, not a buffer
    with tempfile.NamedTemporaryFile(delete=False, suffix=".pdf") as tmp:
        content = await file.read()
        tmp.write(content)
        tmp_path = tmp.name

    try:
        result = converter.convert(tmp_path)
        doc = result.document

        sections = []

        # Walk through all document elements in reading order
        for element, _level in doc.iterate_items():
            element_type = type(element).__name__

            if element_type == "TextItem":
                sections.append({
                    "type": "paragraph",
                    "text": element.text,
                    "page": element.prov[0].page_no if element.prov else None
                })

            elif element_type == "SectionHeaderItem":
                sections.append({
                    "type": "heading",
                    "level": element.level,
                    "text": element.text,
                    "page": element.prov[0].page_no if element.prov else None
                })

            elif element_type == "TableItem":
                # Convert table to markdown string for easy embedding
                table_md = element.export_to_markdown()
                sections.append({
                    "type": "table",
                    "text": table_md,
                    "page": element.prov[0].page_no if element.prov else None
                })

            elif element_type == "PictureItem":
                sections.append({
                    "type": "figure",
                    "text": f"[Figure on page {element.prov[0].page_no if element.prov else '?'}]",
                    "page": element.prov[0].page_no if element.prov else None
                })

        return JSONResponse({
            "filename": file.filename,
            "total_pages": len(doc.pages),
            "total_sections": len(sections),
            "sections": sections
        })

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    finally:
        os.unlink(tmp_path)  # always clean up temp file